# Cloud Dashboard Redesign — Technical implementation plan (Part B)

**Status:** plan, 2026-12-06. Nothing here is built.
**Implements:** `docs/Cloud-Dashboard-Redesign-Spec.md` Part B (B.1–B.19) with the owner decisions below.
**Pairs with:** `docs/Cloud-Dashboard-UIUX-Plan.md` (frontend). Its API contract (C-1 … C-22) is adopted here, with the amendments in §3.2. Where the two files disagree, §3.2 of this file wins for the server side and the frontend plan must take the amendment.
**Written for:** an implementor (Sonnet) with only this file, the spec, the frontend plan and the repo. Follow it in order. **Do not commit or push** (CLAUDE.md rule 7). Read `CLAUDE.md` "Key invariants" before starting; each task lists the invariants it touches.

---

## 0. Fixed owner decisions (do not reopen)

| # | Decision |
|---|---|
| D1 | Approvals = left half add-a-person form, right half people list (who has access to what; change, remove). Computers live in Fleet → Computers only. |
| D2 | Computer limit reached: the new computer's sign-in is refused with a plain message, computers already signed in keep working, the admin gets a bell line. Per-plan numbers are the owner's: they are **config** (`SKILL_PLAN_COMPUTERS`). |
| D3 | In-app email + password sign-in: a one-day spike first (§5.6). Fallback: an email box that opens the browser sign-in with the email filled in. |
| D4 | Fleet success target 95 %, Trouble floor 85 %, judge only from 10 runs; "Not now" hides a fix card for one day; Audit stays in the sidebar; phone collected, not verified. |
| D5 | **Only the admin makes, renames and deletes groups, on the website**, with no extra approval. People in the Conxa app can no longer add or rename groups; there are no group requests. Task T2. |
| D6 | The admin's own row in the people list has no Remove and its groups cannot be edited there (the admin holds every group). |
| D7 | Settings → Company is read-only ("To change these, write to support."). No endpoint edits the profile after it exists. |
| D8 | Undo after Deploy is shown for 60 seconds on the card (frontend only); after that, Undo stays available from Fleet → History while the fix is live. |

---

## 1. What the code says that the spec does not (read first)

These were found reading the real code. They change what is built. Each is handled in the task named.

| # | Finding | Consequence | Task |
|---|---|---|---|
| F1 | `cmd_ai_fix_submit` (`conxa-builder/python/handlers/my_workflows.py:502`) is **never called** by the renderer. The AI-drives-the-failed-run path is TODO **LF-6**. | No fix ever reaches the cloud today. Fix cards, Fleet → Waiting/History and "Fixed by AI" will be empty until LF-6 ships. Build everything anyway and test it through the API. | T3, T4 |
| F2 | There are **three** "computer" lists: (a) `workspace_devices` keyed by `X-Conxa-Machine` hash, limited by plan `machines`, checked on the LLM proxy and compile reserve (`api/machine_binding.py`); (b) per-person machine tokens from `POST /computer-sign-in`, keyed by `install_id` (`services/agent_auth.py`); (c) runtime phone-home rows keyed by `install_id` (`runtime_registrations`, `GET /telemetry/runtimes`, today's Fleet page). | **One computer = one `install_id`** (the runtime and the app share it: `computer_runtime.install_id`, `runtime/app/install_identity.js`). The limit is checked only at `POST /computer-sign-in`. List (a) and its limit are deleted. | T0.2 |
| F3 | A person invited to **run only** gets a Clerk *application* invitation (no organisation). Their app token then has no `org_id`, so the cloud puts them in a `personal_<user>` workspace where they are not on any roster. Nothing maps them to their company. | The app must find a person's company from their verified email (`access.home_workspace`, §5.3). Without this, employees cannot sign in at all. | T0.3 |
| F4 | The spec's Clerk webhook "removes a brand-new account whose email is an employee's". The employee's **own** Clerk account (made by the invitation) has that email: the webhook would delete the login they need for the app. | **Do not build the webhook.** The dashboard refusal (`403 employee_email`) is the gate; there is no orphan: the account is the employee's real login. | T0.3 |
| F5 | The spec names `SignInPane.tsx` for the app sign-in. That is the group app sign-in pane. The Conxa account sign-in is `LoginOverlay.tsx` + `python/services/auth_service.py::login` + `handlers/session.py::cmd_login`. | Use those files. | T0.6 |
| F6 | `seed_recorded_baseline` stores minutes under `"{workspace_id}/{skill}"` (e.g. `org_ABC/pay`) but `roi()` looks up `"{company}/{workflow}"` where company is `workspace_dir_slug` (`org_abc`). The recorded minutes never match, so every workflow silently uses the **default 8 minutes** — a guessed number. | Impact (A.12, "never guessed") must look up by skill slug in both key forms and never use `default_minutes`. Fix the seed key too. | T7b |
| F7 | `GET /workflows/{workflow_id}` exists (`workflow_routes.py:145`). A new `GET /workflows/summary` matches it unless registered **before** it in the same router (the existing `/name-check` pattern). | Register `/workflows/summary` in `workflow_routes.py` above `/{workflow_id}`. | T7 |
| F8 | A failure taxonomy already exists: `services/failure_types.py::kind_of(code)` (`element_moved`, `popup`, `sign_in`, `wrong_tab`, `slow_or_unreachable`, `layout`, `unconfirmed`, `input`, `ambiguous`, `not_found`, `file_not_downloaded`, `unanswered`, `human_check`, `stopped_by_person`, `website_fault`, `unknown`). The spec invents a second list. | The computer sends the raw runtime **code**; the cloud derives the kind with `kind_of`. One list. `FailureType` in the contract = these kinds. | T3 |
| F9 | Audit kinds `sign_in_expired` and `bucket_saved` are in the allowlist but **nothing sends them**. | The `sign_in_expired` attention item is derived from run results (last run of a workflow failed with kind `sign_in`, nothing has worked since). The app name is not known: `app_name` is `null`. | T5 |
| F10 | The "release waiting" bell kind already exists as `workflow_waiting` (`publish_routes.py:415`). | Keep `workflow_waiting`; do not add `release_waiting` as a notice kind. The attention item kind stays `release_waiting`. | T4 |
| F11 | Audit names today: `person_invite`, `person_update`, `person_revoke`, `group_access_change` (and `AuditPage.tsx` filters on them). | Keep these names (old lines stay consistent). Add a `reason` (the confirmation sentence) to their metadata. New names only for new acts: `ai_fix_rejected`, `ai_fix_rolled_back`, `computer_signed_out`, `company_created`. | T4, T6 |
| F12 | A server gate `403 profile_incomplete` on every admin route breaks every existing test that calls an admin route, and locks every **existing** company's admin out until they fill the form. | Test fixture in `tests/conftest.py` (T0.4). Existing companies see the form once inside the app (frontend plan §10.1 must also handle "signed in, has an organisation, `profile` is `null`"). | T0.4 |
| F13 | The app calls `POST /computer-sign-in` on **every** Refresh (`cmd_my_workflows`). | "Sign out this computer" frees its place, but if that person refreshes on it again it takes a place again (if one is free). To keep someone off, remove the person. Said plainly in the Computers tab help text. | T0.2 |
| F14 | Spec A.5.2: "All good" needs success ≥ target, "Trouble" is below the floor, "Needs you" needs an item. Success between 85 % and 95 % with no item fits no state. | New attention kind `success_below_target` (lowest urgency) so the state is "Needs you" with one card. | T5 |
| F15 | Free plan: `analytics_retention_days = 0` and every `/tracking/*` route needs `ops_tier` ≥ basic. | The new admin routes use the same retention cutoff (Free sees "No runs yet") but do **not** add an ops-tier gate (fix cards and attention must work on every plan). Owner (2026-12-06): Free keeps a few days of run history, as config: Free `analytics_retention_days` 0 → **7** (`entitlements.py` PLAN_LIMITS free row; still overridable per company). | T5 |
| F16 | Tracking `uid` is the computer's `install_id` (`server.js:1412`); the run's trigger is not in tracking. | Runs tab: person = whoever is signed in on that `install_id` (`agent_auth.find_install`); `trigger` is `null`. | T7 |
| F17 | Groups are made **in the app** today: each computer keeps local groups (`conxa_core/storage/group_store.py`) and pushes them with `PUT /workflows/{gen}/groups/{id}` (`handlers/groups.py::_sync_group_to_cloud`, called for every group on each `list_groups`); the cloud marks new ones and renames `pending`. **Nothing pulls a cloud group into the app** (`shared_google.pull_group_apps` skips groups the computer lacks). | D5 needs the reverse: the app pulls the company's groups and stops pushing them. Without the pull, a group the admin makes is invisible to builders. | T2 |
| F18 | The folder a released skill sits in on a computer is built from the **group name** (`release_routes._skill_dir_group`: `"{name-slug}-{id[:8]}"`). A rename would move skills to a new folder at their next release, while older skills keep the old folder. | Freeze the folder name per group the first time it is computed (`dir_name` on the group row). A rename then changes only the shown name. | T2 |
| F19 | The Practice tour makes a local group named "Practice" with `createGroup` (`TourLayer.tsx:39`). | Keep a local-only create for the practice group (it never reaches the cloud, per the practice invariant). | T2 |

---

## 2. Ground rules for every task

1. **Tests first.** Write the named tests, see them fail, then build. Backend tests live in `conxa-cloud/tests/`, use the fake-Clerk pattern in `tests/test_access_approvals.py` (`_claims`, `_as(email, role, kind)`, `monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)`).
2. Run `cd conxa-cloud && pytest -q tests` after every task. Two tests are known flaky (TODO.md "Test lanes"): `test_test_flow.py::test_prepare_prefills_recorded_values_and_names_what_cant_be_undone`, `test_llm_router_backoff.py::test_waits_for_soonest_cooldown_then_succeeds`. Ignore only those.
3. Every new admin route: `principal = current_principal(request); require_admin(principal)` first line. A token with a `client_id` must get `403 admin_role_required`. Add each new path to the parametrised test in T5 (`test_admin_routes_refuse_app_tokens`).
4. **No payload carries** a typed value, page text, label, address or file name. Names allowed: workflow names, group names, people's names, step names built by `conxa_core/step_words.py` (§5.4). The contract test in T5 checks this.
5. Error codes go in `detail`; add the plain sentence for every new code to `backend/app/api/errors.py` (the map at the top) and, for codes the app can see, to `conxa-builder/python/backend.py::_entitlement_error_message` and `conxa-builder/electron/renderer/src/lib/errorMessages.ts`.
6. Keep existing style: plain-English docstrings, `from __future__ import annotations`, `HTTPException(status_code=…, detail="code")`.
7. After each task: add a `FIX.md` entry (CLAUDE.md "Keeping docs current"); docs per §8 at the end.

---

## 3. API contract

### 3.1 Base

All under `/api/v1`. All admin-only except where marked. Times epoch **ms**. Types are the frontend plan's §3 (`src/api/adminApi.ts`), adopted as written except the amendments below.

### 3.2 Amendments to the frontend plan's contract (the frontend plan must take these)

| C-# | Change | Why |
|---|---|---|
| shared `FailureType` | Replace the union with: `'element_moved' \| 'popup' \| 'sign_in' \| 'wrong_tab' \| 'slow_or_unreachable' \| 'layout' \| 'unconfirmed' \| 'input' \| 'ambiguous' \| 'not_found' \| 'file_not_downloaded' \| 'unanswered' \| 'human_check' \| 'stopped_by_person' \| 'website_fault' \| 'unknown'`. Labels come from the server (`words`), so the UI only needs it for filters and Details. | F8: one taxonomy, already used by the scoreboard. |
| C-2 | (No `group_waiting` kind and no `groups_waiting` count: D5 removed group requests.) Add kind `'success_below_target'` (severity 5, listed after `sign_in_expired`): sentence "Success was {pct}% {rangeWord}, under the 95% aim. Open Workflows to see which one slipped." Button **Open Workflows** → `/workflows`. Field `count` = success percent (integer). `wrong_action` stays in the union but **is never sent** (there is no signal for a wrong action yet; see C-7). `run_id` may be absent on `run_waiting` (a scheduled run waiting for a sign-in has no run id): link to `/workflows/{g}/{wf}?tab=runs` then. `app_name` is always `null` (F9): the sentence becomes "The saved sign-in used by {workflow} in {group} has expired…". Add query `?counts_only=1`: answers `items: []` and the counts without reading run records (cheap; use it for the sidebar badges poll). | F14, F9; badges must not scan every run each minute. |
| C-3 | `technical.failure_type` uses the new `FailureType`. Add `technical.failure_code: string \| null` (the raw runtime code, Details only). `outcome` stays `'waiting'\|'deployed'\|'rejected'\|'rolled_back'`; a fix deployed by the old auto-approve setting reads `outcome: 'deployed'`, `decided_by: 'Automatic (old setting)'`. Superseded or withdrawn fix rows are not listed. | F8, B.18. |
| C-4 | Body `{ reason: string }` max 300 characters (longer → `422`). | Bound what is stored in the audit line. |
| C-7 | `honest.wrong_actions: number \| null` — `null` means "not measured yet" (UI: "Not measured yet", neutral, never red). `by_kind[].rules` is filled only on `element_moved` (Tier A rules find elements; no other kind can be attributed). | "Never invent a number" (B.11). |
| C-8 | `trigger: Trigger \| null` (always `null` today, F16). `person` comes from who is signed in on that computer. Filter `trigger=` accepted and ignored until runs carry it. | F16. |
| C-9 | The endpoint is `GET /workflows/v2/skill-packs/versions?skill_slug=` (`publish_routes.py:463`), not `/releases`. `origin` is `'ai_fix'` or `'recorded'`; `'edited'` is never sent (nothing records it). | Real route; no data for "edited". |
| C-13 | Response `members[].role` adds nothing; an `org_admin` person is not listed (the admin holds every group). | Admin is not a group member. |
| C-14 | `computer_id` = the computer's `install_id`. Sign-out also writes the audit line `computer_signed_out`. | F2. |
| C-15 | The endpoint is `GET /entitlements/current`. `meters.seats` **and** `meters.machines` are removed; `meters.computers` added. | Real route; F2. |
| C-17 | Adopted as written (`POST /groups`, `PATCH /groups/{group_id}`, `409 group_name_taken`, `400 group_name_required`). The name clash rule is `conxa_core.slugs.name_key` (case and spaces ignored) against every group that is not deleted. Rename keeps `group_id` and the computer folder (F18). | D5. |
| C-18 | Removed: `POST /approvals/groups/{group_id}` is deleted on the server, and `GET /approvals` stops returning `groups`. | D5. |
| C-19 | `/me` also answers `profile_complete: boolean` and `run_groups`, `build_groups` (ids). `403 employee_email` is answered only to a **browser** token (no `client_id`); the app gets `/me` as usual. | The app reads `/me` too. |
| C-20 | `403 employee_email` and also `409 already_admin` never happen on a repeat: a repeat submit returns the first result. A signed-in admin whose company exists but has no profile posts the same body: the company is not re-created, only the profile is saved (`org_id` = the existing one). | F12 existing companies. |

### 3.3 Endpoint table (server view)

| C-# | Method, path | Router file | Service |
|---|---|---|---|
| C-1 | `GET /dashboard/fleet?range=7d\|30d\|90d` | `api/admin_routes.py` (new) | `services/fleet.py::fleet` |
| C-2 | `GET /dashboard/attention?range=&counts_only=` | `api/admin_routes.py` | `services/fleet.py::attention` |
| C-3 | `GET /fixes?status=waiting\|history&workflow=&group=&outcome=&range=`, `GET /fixes/{fix_id}` | `api/admin_routes.py` | `services/fixes.py` |
| C-4 | `POST /fixes/{fix_id}/deploy\|undo\|reject\|snooze` | `api/admin_routes.py` | `services/fixes.py` + `release_routes.release_version/rollback_version/_close_submission` |
| C-5 | `GET /groups/summary?range=` | `api/admin_routes.py` | `services/fleet.py::group_summary` |
| C-6 | `GET /workflows/summary?group=&range=` | `api/workflow_routes.py` (above `/{workflow_id}`) | `services/fleet.py::workflow_rows` |
| C-7 | `GET /tracking/workflows/{company}/{slug}?range=` (EXT) | `api/tracking_routes.py` | `services/tracking_analytics.py::workflow_detail` + `services/fleet.py::honest_numbers` |
| C-8 | `GET /workflows/{skill_slug}/runs?range=&result=&person=&trigger=&cursor=` | `api/workflow_routes.py` | `services/fleet.py::workflow_runs` |
| C-9 | `GET /workflows/v2/skill-packs/versions?skill_slug=` (EXT) | `api/publish_routes.py:463` | — |
| C-10 | `GET /people?status=invited\|active` (EXT) | `api/people_routes.py` | `services/access.py::person_view` |
| C-11 | `POST /people` (EXT, body replaced) | `api/people_routes.py` | `access.invite` |
| C-12 | `PATCH /people/{email}` (EXT), `POST /people/{email}/revoke` (body `{confirm_text}` optional), `POST /people/{email}/reinvite` | `api/people_routes.py` | `access.update_person`, `access.revoke` |
| C-13 | `GET /groups/{group_id}/access` (EXT shape), `PUT /groups/{group_id}/access/{email}` (NEW) | `api/people_routes.py` | `access.set_member_role` |
| C-14 | `GET /computers`, `POST /computers/{computer_id}/sign-out` | `api/admin_routes.py` | `services/agent_auth.py` |
| C-15 | `GET /entitlements/current` (EXT) | `api/entitlement_routes.py` | `entitlements.current_entitlements` |
| C-16 | `GET /impact?range=` | `api/admin_routes.py` | `services/tracking_analytics.py::impact` |
| C-17 | `POST /groups`, `PATCH /groups/{group_id}` | `api/admin_routes.py` | `api/skillpack_storage.save_known_group` (T2) |
| C-19 | `GET /me` (EXT) | `api/product_routes.py` | `access.me` |
| C-20 | `POST /onboarding` (dashboard token, **not** `require_admin`: the caller has no company yet) | `api/admin_routes.py` | `access.create_company` |
| C-22 | `GET /notifications` (EXT: `resolved: boolean` per line) | `api/notices_routes.py` | `notices.listing` |

**Removed:** `PUT /workflows/{gen}/ai-fix-policy` (B.18), `GET /entitlements/machines`, `POST /entitlements/machines/revoke` (F2), `POST /approvals/groups/{group_id}` and the `groups` list of `GET /approvals` (D5). **Changed:** `PUT /workflows/{gen}/groups/{group_id}` (the app's old group push) answers `403 groups_admin_only` for a new group or a new name, and stays a quiet no-op for an unchanged one (T2). Kept but no longer used by the dashboard: `GET/POST /telemetry/runtimes*`, `PUT /groups/{group_id}/access` (whole map; tests use it), `GET /people/{email}/devices`, `DELETE /people/{email}/devices/{token_id}`.

---

## 4. Build order and dependencies

```
T0.1 auto-approve removed ─────────────────────────────┐
T0.2 computers replace seats ───────────┐              │
T0.3 email index, employee gate, app ───┼─> T0.4 onboarding + profile gate
     home workspace, not_invited        │
T0.5 spike (app, independent) ──────────┴─> T0.6 app sign-in screen
T1   bell: resolved + routes (tiny)
T2   groups are admin-only (cloud C-17, app pull, migration)   (before T6, T7)
T3   failure record + step words ──> T4 fixes service + C-3/C-4 ──> T5 fleet + attention (C-1/C-2)
T6   people + access (C-10..C-13)   (needs T0.2, T0.3)
T7   workflows (C-5..C-9)           (needs T2, T4, T5)
T7b  impact (C-16)
T8   docs
```

Frontend phases in `Cloud-Dashboard-UIUX-Plan.md` §13 map to these: its Phase 1 needs T1 and the `counts_only` part of T5; Phase 3 needs T4+T5; Phase 4 needs T6 (and T2 for "Create a group"); Phase 5 needs T2+T7; Phase 6 needs T7b; Phase 7 needs T0.4; Phase 8 needs T0.6. Do T0.x before any frontend phase.

---

## 5. Tasks

### T0.1 Remove "let fixes go live without asking" (B.18)

**Invariant touched:** CLAUDE.md "AI fixes" (becomes unconditional). Nothing else.

Tests first (`tests/test_ai_fixes.py`):
- Delete `test_automatic_approval_is_off_until_the_admin_turns_it_on`.
- Add `test_every_fix_waits_even_when_an_old_auto_flag_is_stored`: write the known-skill row with `auto_approve_ai_fixes: True` (`db_set(skillpack_known_skills_ns(), "wrk_local:pay", {...})`), post a valid fix, assert answer `status == "waiting_for_admin"`, the stable version is unchanged, the version row `status == "ready"`, `ai_fix.allowed_by == ""`, one notice of kind `ai_fix_waiting` with route `/fleet?tab=waiting`.
- Add `test_the_auto_approve_route_is_gone`: `PUT /api/v1/workflows/v2/ai-fix-policy` answers 404 or 405.

Code:
1. `conxa-cloud/backend/app/api/ai_fix_routes.py`: delete `PolicyBody`, `put_ai_fix_policy`, and lines 135–141 (`auto = …` block). Always call `notices.add(principal.workspace_id, "ai_fix_waiting", "An AI fix is waiting for your approval.", "/fleet?tab=waiting", f"ai_fix:{slug}:{skill_slug}:{version}")` and return `{"version": version, "status": "waiting_for_admin", "release_notes": note}`. Remove the now unused imports (`release_version`, `require_admin`, `skillpack_known_skills_ns`) after grepping the file. Rewrite the module docstring: "Only the admin releases it."
2. `api/release_routes.py::get_groups`: drop the `"auto_approve_ai_fixes"` key. `release_version` docstring: drop "and the automatic approval of an AI fix…".
3. Stored rows: **no migration script**. The field stays inert in old known-skill rows; nothing reads it after this task. The test above is the proof.
4. `conxa-builder/python/handlers/my_workflows.py::cmd_ai_fix_submit`: return `{"version": reply.get("version"), "released": False, "message": "The fix was sent to your admin to approve."}`.
5. Frontend (owned by the frontend plan, listed so nothing is missed): `src/api/workflowsApi.ts` remove `setAiFixPolicy` and `auto_approve_ai_fixes` from types; `src/WorkflowReleasePage.tsx` remove the switch.
6. `TODO.md` LF-5 line "The per-workflow 'approve AI fixes automatically' switch moves to LF-6" → delete that sentence (the switch is gone).

### T0.2 Computers replace builder seats (B.19)

**Invariants touched:** "A computer gets workflows only through `runtime/sync.js` with the signed-in person's own token" (unchanged: the limit is only at sign-in, sync is never refused for it); "A revoked agent sign-in is answered with an empty skill list" (unchanged).

Definition: **a computer** = one `install_id` with at least one non-revoked machine token in the workspace (`agent_tokens` rows). Used = count of such `install_id`s.

Tests first (`tests/test_computers.py`, new; reuse the fixture style of `test_access_approvals.py`, plan `starter`, `monkeypatch.setattr(settings, "plan_computers", '{"starter": 2}')`):
- `test_the_limit_refuses_a_new_computer_and_not_one_already_signed_in`: two people sign in on `m1`, `m2` → 200; a third on `m3` → `409 computer_limit`; `m1` signs in again → 200; one admin notice of kind `computer_limit`, route `/fleet?tab=computers`.
- `test_signing_out_a_computer_frees_its_place`: after the above, `POST /api/v1/computers/m1/sign-out` (admin) → `m3` signs in → 200; `m1`'s delta answers an empty skill list.
- `test_an_existing_computer_survives_a_lowered_limit`: 2 signed in, set limit 1, both deltas still serve their workflows, both re-sign-ins succeed, a new one is refused.
- `test_two_people_on_one_computer_use_one_place`: same `install_id`, two emails → used == 1.
- `test_invites_have_no_seat_limit`: free plan, invite 5 builders → all 200.
- `test_entitlements_show_computers_not_seats`: `GET /entitlements/current` has `meters.computers == {"used": n, "limit": 2, …}` and no `seats`, no `machines`.
- `test_computers_list_names_the_person_and_never_an_address`: `GET /computers` rows have `computer_id`, `name`, `person`, `online`, `status`; JSON has no `last_ip`.
- Rewrite/delete in `tests/test_access_approvals.py`: `test_trial_is_one_builder_and_runners_are_unlimited` (delete), `test_revoking_a_builder_frees_the_seat` (delete), `test_reassign_moves_the_seat_and_the_group_permissions` (rename to `…moves_the_group_permissions`, drop seat asserts). In `tests/test_entitlements.py` delete the machine-slot tests; in `tests/test_billing_tiers.py` change `seats` asserts to `computers`.

Code:
1. `packages/conxa-core/conxa_core/config.py`: replace `entitlements_enforce_machines` and `entitlements_enforce_seats` with `entitlements_enforce_computers: bool = True`; add `plan_computers: str = '{"free": 1, "starter": 3, "pro": 10, "enterprise": 25}'` with comment `# per-plan computer limits (owner sets the numbers, O-11); env SKILL_PLAN_COMPUTERS`. Numbers are placeholders equal to the old seats.
2. `backend/app/services/entitlements.py`:
   - `PLAN_LIMITS`: delete `"seats"` and `"machines"` from every plan. `development` keeps unlimited by a `None` default below.
   - `_limits_from_billing`: after `limits = dict(PLAN_LIMITS[plan])` add `limits["computers"] = None if plan == "development" else _plan_computers().get(plan)` where `_plan_computers()` parses `settings.plan_computers` with `json.loads`, returns `{}` and logs an error on bad JSON (a missing plan means unlimited — log it).
   - `_QUOTA_ALIASES`: delete `seats`, `seat_limit`; map `machines`, `machine_limit`, `computers`, `computer_limit` → `"computers"` (an Enterprise contract's old `machines` override carries over; an old `seats` override is ignored).
   - Delete `DEVICE_NS`, `_device_key`, `_workspace_devices`, `list_machines`, `machine_count`, `ensure_machine_slot`, `revoke_machine` (grep first: only `entitlement_routes.py` and `machine_binding.py` use them).
   - `current_entitlements`: delete the `"seats"` and `"machines"` meters; add `"computers": _meter(agent_auth.computer_count(workspace_id), limits["computers"])` (import `agent_auth` inside the function, like `access`).
3. Delete `backend/app/api/machine_binding.py` and its calls: `llm_proxy_routes.py` (two `register_request_machine` lines + import), `entitlement_routes.py` (one call + import), `video_routes.py` (call + import). Delete `GET /entitlements/machines`, `POST /entitlements/machines/revoke`, `RevokeMachineBody`. Keep `legal.py` reading `x-conxa-machine` (acceptance record only).
4. `backend/app/services/agent_auth.py` add:
   ```python
   def computers(workspace_id: str) -> dict[str, dict[str, Any]]:
       """install_id -> its newest non-revoked token row: the computers using a place."""
   def computer_count(workspace_id: str) -> int:
   def sign_out_computer(workspace_id: str, install_id: str) -> int:
       """Revoke every token on this computer (all people). Rows are kept, so its next sync empties it."""
   ```
   Fix the module docstring: there is a limit on computers, checked at sign-in.
5. `backend/app/api/people_routes.py::post_computer_sign_in`: after the `me` check, under `with _locked_store(f"computers:{principal.workspace_id}"):` (import from `app.services.entitlements`): if `body.install_id` is not in `agent_auth.computers(ws)` and `settings.entitlements_enforce_computers` and limit is not `None` and `computer_count(ws) >= limit` → `notices.add(ws, "computer_limit", "A new computer could not sign in: your company has used all its computers.", "/fleet?tab=computers", "computer_limit")` then `raise HTTPException(409, "computer_limit")`. Issue the token inside the same lock.
6. `backend/app/services/access.py`: delete `limits_for`, `builder_count`, `_check_seats` and every call (`invite`, `update_person`, `reinvite`, `_seat_admin`). Module docstring: drop "seat counts"; "Build workflows" is no longer "a seat". `require_builder` keeps the wire code `builder_seat_required` (old apps map it) but its sentence in `errors.py` and the app maps becomes "You can't build workflows here. Ask your admin." `deps.py` docstrings: drop "Seats are enforced…".
7. `people_routes.get_people`: drop `"seats"` (T6 replaces the response anyway).
8. New route (in `api/admin_routes.py`, T5 creates the file; create it here if T5 is not done): `GET /computers` → `{computers: [...], used, limit}`; each row from `agent_auth.computers` plus revoked ones (status `signed_out`) joined with `runtime_registrations` on `install_id` (`db_list("runtime_registrations")`, same workspace): `name` = token `device_name` or registration `hostname` or `"Computer"`; `person` = `{email, name}` from the roster (`access.get_person`); `app_version` = registration `runtime_version` or `""`; `last_seen` = max(token `last_seen`, registration `last_seen`) × 1000; `online` = last_seen within 20 minutes (token `touch` writes at most every 10 minutes); `status` = `signed_out` if every token revoked, `stale` if last_seen older than 30 days, else `active`. `POST /computers/{computer_id}/sign-out` → `sign_out_computer`, audit `computer_signed_out` `{install_id}`, answer the row; `404 computer_not_found` if no token.
9. App: `conxa-builder/electron/renderer/src/components/EntitlementMeters.tsx` replace `seats`/`machines` with `computers` (label "Computers", `Monitor` icon, counted like the old seats in `isCount`); `api/usageApi.ts` key union. `python/backend.py::_entitlement_error_message`: delete the three seat/machine lines; add `"computer_limit": "Your company has used all its computers. Ask your admin."`. Same text in `renderer/src/lib/errorMessages.ts`.
10. Computers tab help text (frontend): "Signing out a computer frees its place. If that person signs in on it again, it takes a place again. To keep someone off, remove them in Approvals."

### T0.3 Email index, employee gate, the app finds a person's company (B.17 email rule)

**Invariants touched:** "Roles and group permissions come from `services/access.py`, never from what a client says" — kept: the company is found from the **verified** email on the server. "A token with a `client_id` is never admin" — kept: `is_admin` still needs `client == "dashboard"`.

Data: new KV namespace `person_email_index`, key = normalised email, value `{"workspaces": {workspace_id: {"admin": bool, "live": bool, "at": float}}}`. Meta key `person_email_index` / `_built` = `{"at": ts}`.

Tests first (`tests/test_email_rule.py`, new):
- `test_an_employee_email_is_refused_on_the_dashboard_and_allowed_in_the_app`: invite RIA (run); `GET /api/v1/me` with `_as(RIA, "member", "dashboard")` → `403 employee_email`; with `_as(RIA, "member", "studio")` → 200.
- `test_an_admin_email_is_allowed_in_both`.
- `test_an_unknown_email_may_use_the_website_and_is_refused_in_the_app`: dashboard `GET /me` 200; studio `POST /computer-sign-in` → `403 not_invited`.
- `test_inviting_an_admins_email_is_refused`: `409 email_is_admin` (another company's admin, and the inviting admin's own email).
- `test_a_removed_employee_can_then_use_the_website`: revoke RIA → dashboard `GET /me` 200.
- `test_a_run_only_person_whose_token_has_no_company_finds_it_by_email`: claims without `org_id` (personal workspace), studio client → `POST /computer-sign-in` answers this company's `workspace_id` slug.
- `test_an_admin_who_is_also_on_another_roster_keeps_the_dashboard`: admin of org A has a live non-admin row in org B (seed directly) → dashboard 200 (admin wins).
- `test_the_index_is_built_once_from_existing_rosters`: seed `org_people__x` rows with `db_set` before any call, clear the `_built` meta, call `access.is_employee_email` → correct.
- Update `test_org_member_in_dashboard_is_not_admin` if it now gets `employee_email` (it should not: EVE is not on a roster).

Code (`backend/app/services/access.py`):
1. `_save_person(workspace_id, row)`: after `db_set`, call `_index(workspace_id, row)`; `forget()` removes the workspace from the email's entry. `_index` writes under `_locked_store(f"email-index:{email}")`: `{"admin": bool(row.get("org_admin")), "live": row.get("status") in ("invited", "active"), "at": time}`.
2. `_ensure_index()`: if `db_get("person_email_index", "_built")` is falsy, for every workspace id in `saas._read_state()["workspaces"]` (add a public `saas.all_workspace_ids()` instead of reaching into `_read_state`) run `_index(ws, row)` for each `list_people(ws)` row, then set `_built`. shortcut comment: "scans every roster once per deployment; fine for hundreds of companies".
3. Public:
   ```python
   def is_admin_email(email: str) -> bool        # any workspace where admin and live
   def is_employee_email(email: str) -> bool     # live non-admin row somewhere AND admin nowhere
   def home_workspace(email: str) -> tuple[str, bool] | None   # (workspace_id, is_admin): admin row first, else newest live row
   def memberships(email: str) -> int            # live rows
   ```
4. `invite()` (T6 rewrites the body; add now): `if is_admin_email(email): raise EntitlementError("email_is_admin", 409)`.
5. `backend/app/api/deps.py::current_principal`, in this order:
   ```python
   principal = principal_from_request(request)
   if principal.auth_provider == "clerk" and principal.client != "dashboard" and principal.workspace_id.startswith("personal_"):
       principal = access.with_home_workspace(principal)   # unchanged when the email is on no roster
   if principal.auth_provider == "clerk" and principal.client == "dashboard" and access.is_employee_email(access.email_for(principal)):
       raise HTTPException(status_code=403, detail="employee_email")
   if access.is_revoked(principal): ...
   ```
   `access.with_home_workspace(p)`: email = `email_for(p)`; `home_workspace(email)`; if found return `dataclasses.replace(p, workspace_id=ws, workspace_slug=workspace_dir_slug(ws), workspace_name=saas.workspace_name_for(ws), role="admin" if is_admin else "basic_member")`. Only for app tokens; a dashboard token is never re-pointed.
   Clerk setting (ops, write in `docs/Auth-and-Updater.md`): email verification must stay required, because this trusts the primary email.
6. `api/people_routes.py::post_computer_sign_in`: `me["status"] == "none"` → `403 not_invited`; keep `agent_access_denied` for any other non-active status. Plain sentences: `not_invited` = "This email has not been given access to Conxa. Ask your admin to invite you." (never says whether an account exists).
7. App: `python/backend.py` map and `errorMessages.ts` add `not_invited`, `employee_email` (not shown in the app, harmless), `account_revoked` sentence "Your admin removed your access."; `renderer/src/lib/shellMode.ts`: when `/me` answers `status: "none"` show the "This email has not been given access…" screen (frontend plan §12 owns the screen).
8. **No Clerk webhook** (F4). Frontend `/welcome` must not show the employee-email page (the invitation lands there); the frontend plan §10.4 already treats it as public.

### T0.4 Company sign-up form and the profile gate (B.17 cloud sign-up)

**Invariants touched:** "All API routes live under /api/v1" (yes). "Nothing is released without the admin" (unchanged).

Tests first (`tests/test_onboarding.py`, new; mark the profile tests `@pytest.mark.profile_gate`):
- `test_each_required_field_is_checked`: missing/blank `company_name`, `first_name`, `last_name`, bad `phone` (`"98765"`, `"+0123"`), unknown `position`, `position: "other"` with blank `position_other` → each `422`.
- `test_a_repeat_submit_makes_one_company`: monkeypatch `clerk_api.create_organization` to count calls → two posts, one call, same `org_id`.
- `test_an_employee_email_cannot_make_a_company`: `403 employee_email`, no Clerk call.
- `test_a_company_without_a_profile_is_refused_by_admin_routes`: org with no profile → `GET /api/v1/people` `403 profile_incomplete`; `GET /api/v1/me` 200 with `profile_complete: false`.
- `test_an_existing_company_saves_its_profile_without_a_new_company`: admin with `org_id` posts → 200, no Clerk call, `profile_complete: true`.
- `test_the_admin_gets_a_person_record_with_run_and_build_everywhere` (O-9): after onboarding the roster row is `org_admin: True`, `roles` both true, `groups_for_email` covers a group created afterwards.
- `tests/conftest.py`: add
  ```python
  import pytest

  @pytest.fixture(autouse=True)
  def _company_profile_done(request, monkeypatch):
      """The profile gate (403 profile_incomplete) is tested on its own; every other test has a finished profile."""
      if "profile_gate" not in request.keywords:
          monkeypatch.setattr("app.services.access.profile_complete", lambda _workspace_id: True)
  ```
  and register the marker in `conxa-cloud/pytest.ini` or `pyproject.toml` (whichever holds pytest config; grep `markers`).

Code:
1. `services/clerk_api.py`: `create_organization(name: str, created_by: str) -> str | None` → `POST /organizations {"name": name, "created_by": created_by}`, returns `id`.
2. `services/access.py`:
   ```python
   POSITIONS = ("owner", "director", "finance_head", "manager", "it_ops", "other")
   def profile_complete(workspace_id: str) -> bool:   # bool(get_settings(ws).get("profile"))
   def create_company(principal, body) -> dict        # see below
   ```
   `create_company`: refuse `is_employee_email(email)` → `EntitlementError("employee_email", 403)`. If `principal.workspace_id.startswith("org_")`: require `is_org_admin(principal)` (else `403 admin_role_required`); if a profile already exists return it unchanged (D7: the profile is never edited through this route), else save profile only. Else: `existing = db_get("onboarding_by_user", principal.user_id)` → return it if present; else `org_id = clerk_api.create_organization(company_name, principal.user_id)` (`None` → `503 clerk_unavailable`), `db_set("onboarding_by_user", user_id, {"org_id": org_id})`. Then for `org_id`: `save_settings(org_id, {"profile": {first_name, last_name, phone, position, position_other, company_name, at}})`; admin roster row `_new_person(email, name=f"{first} {last}", roles={"builder": True, "runner": True}, user_id=principal.user_id, org_admin=True, first_name=…, last_name=…)` with `status="active"`, `_save_person`; audit `record_audit(org_id, "company_created", resource_type="workspace", user_id=…)`. Return `{"org_id": org_id, "workspace_id": org_id}`. Email: `email_for(principal)` (falls back to Clerk).
3. `services/rbac.py::require_admin`: after the role check add
   ```python
   from app.services import access  # access imports rbac's neighbours; import here to avoid a cycle
   if principal.auth_provider == "clerk" and not access.profile_complete(principal.workspace_id):
       raise HTTPException(status_code=403, detail="profile_incomplete")
   ```
   Call through the module (`access.profile_complete`), so the test fixture's monkeypatch applies.
4. `api/admin_routes.py`: `POST /onboarding` with a Pydantic body: `company_name` 1–80, `first_name` 1–60, `last_name` 1–60 (all `.strip()`ed, blank → 422 via validator), `phone` `pattern=r"^\+[1-9]\d{6,14}$"`, `position: Literal[...]`, `position_other` ≤ 60 required when `position == "other"`. Caller must be `client == "dashboard"` and Clerk (else `403`).
5. `access.me()` adds `profile_complete`, `run_groups`, `build_groups` (T6 helper), `first_name`, `last_name`, `memberships`, and `profile` (`{phone, position}` or `None`, admin only).
6. Ops (owner, Clerk dashboard): turn off "members can create organisations" so `POST /onboarding` is the only way a company appears. Write it in `docs/Auth-and-Updater.md`.

### T0.5 Spike: in-app email and password (O-10, D3) — one day, no product code kept unless it passes

Goal: prove the app can turn an email + password into **the same Clerk OAuth token** the browser flow gives (`client_id` = the Studio client), without showing a web page and without the password passing through any Conxa server.

Steps (scratch script, outside the repo, e.g. the session scratchpad; Python `requests` with a cookie jar):
1. Clerk Frontend API (FAPI = the instance's frontend API host): `POST {fapi}/v1/client/sign_ins?_is_native=1` with `identifier`, `password`, `strategy=password` (or `POST /v1/client/sign_ins` then `/attempt_first_factor`). Keep the `Authorization` client token Clerk returns in native mode.
2. With that client session, request `GET {clerk_domain}/oauth/authorize?response_type=code&client_id=<studio>&redirect_uri=http://127.0.0.1:52741/cb&scope=profile email offline_access user:org:read&state=…&code_challenge=…&code_challenge_method=S256&prompt=none`, sending the session as Clerk expects (try both: the native `Authorization` header, and the `__client` cookie on the FAPI domain). Do not follow redirects.
3. Also test `login_hint=<email>` on the same authorize URL in a real browser (for the fallback).

**Pass** (all must hold, on a dev instance and with a real test user):
- (a) step 2 answers `302` to the `redirect_uri` with `code` and the same `state`, no HTML page;
- (b) `auth_service._exchange_code` with that code gives an access token; `GET /api/v1/me` with it answers `is_admin: false` and the token's `client_id` is the Studio client (`Principal.client == "studio"`);
- (c) wrong password gives a distinct error code (map to "That email and password do not match.");
- (d) works for a user created by an invitation who set a password, and gives a clear code (not a hang) when Clerk asks for a second factor or a new-device email code ("Client Trust").

**Fail** = any of (a)–(d) not met → build the fallback only. Record the result and the exact requests in `docs/Auth-and-Updater.md` §1.1.

### T0.6 The app's sign-in screen (A.11.2)

**Invariant:** "A token with a `client_id` is never admin" — both variants produce the same app token. Tokens stay in the OS keyring (unchanged `_save`). No "Create account" in the app.

Files: `conxa-builder/python/services/auth_service.py`, `python/handlers/session.py`, `electron/renderer/src/components/LoginOverlay.tsx` (screen owned by the frontend plan §12).

- **Both variants:** `login(self, *, on_event=None, login_hint: str = "")` adds `"login_hint": login_hint` to the authorize params when given (remove it if the spike showed Clerk rejects it). `cmd_login(payload)` passes `payload.get("email", "")[:320]`. Google button = `cmd_login` with no email (browser).
- **Variant A (spike passed):** `auth_service.login_with_password(email, password)` = the spike's two calls, then the existing `_exchange_code`, `_fetch_userinfo_with_retry`, `_claims`, `_save`. New `cmd_login_password(payload)`; add `"login_password"` to whatever command log the backend writes and **redact `password`** there (grep `backend.py` for the place commands are logged; if payloads are logged, drop the `password` key before logging). Never keep the password after the call.
- **Variant B (spike failed):** only the email box → `cmd_login({email})`.
- After sign-in, the existing first-run gate order (shell spec B.14) is unchanged; `shellMode.ts` reads `/me`: `status: "none"` → not-invited screen; `can_chat`/`can_build` hide tabs (exists).
- Tests: `conxa-builder` Python tests (where `auth_service` is tested; grep `tests` for `auth_service`): `test_login_hint_is_added_only_when_given`; Variant A: `test_password_login_never_logs_the_password` (capture logs, assert the password string is absent).

### T1 Bell: resolved lines and new routes (B.10, B.4 "bell vs list")

Tests first (`tests/test_admin_bell.py`): `test_a_line_whose_fix_or_release_was_decided_reads_resolved` (add an `ai_fix_waiting` line with `dedupe_key="ai_fix:{slug}:{skill}:{v}"`, flip the version row to `published`, listing has `resolved: True`); `test_old_approvals_routes_point_to_the_new_pages`.

Code (`services/notices.py::listing`): for each row, `resolved` = for `dedupe_key` starting `ai_fix:` or `publish:` → split `slug:skill:version`, read `db_get(skillpack_versions_ns(slug, skill), version)`, resolved when its `status != "ready"`; any other kind → `False`. Old routes: kind `ai_fix_waiting` with route `/approvals` → `/fleet?tab=waiting`; kind `workflow_waiting` with route `/approvals` → `/workflows`. `publish_routes.py:415` new lines use route `/workflows`. Cheap: one KV read per such line.

### T2 Groups are made only by the admin, on the website (D5, C-17, frontend plan §12.4)

**Invariants touched:** "Nothing is released without the admin" (stronger: groups too); "permissions follow a skill's `released_group_id`" (unchanged: `group_id` never changes on rename); "A practice demo … never reaches the cloud" (the practice group stays local); "Studio sync moves only what `studio_sync_files.py` allows" (no change: groups come through the existing groups route, not Studio sync).

Tests first (`conxa-cloud/tests/test_groups_admin_only.py`, new):
- `test_the_admin_creates_a_group_that_needs_no_approval`: `POST /api/v1/groups {"name": "GST Team"}` → 200, `group_id` is a UUID, known group `status == "approved"`, a skill pack exists for the workspace, audit `group_created`.
- `test_a_name_already_used_is_refused_whatever_its_case`: `"gst  team"` → `409 group_name_taken`; blank → `400 group_name_required`; a deleted group's name may be reused.
- `test_rename_keeps_the_id_the_people_and_the_computer_folder`: release a skill in the group, note `pack.json` `skill_groups[skill]`, `PATCH` the name, release a new version → same folder value; `get_group_access` unchanged; audit `group_renamed` `{from, to}`.
- `test_group_routes_are_admin_only`: studio token → 403 on `POST /groups` and `PATCH /groups/{id}`.
- `test_the_app_can_no_longer_add_or_rename_a_group`: studio builder `PUT /api/v1/workflows/v2/groups/{new_id}` → `403 groups_admin_only`; on an existing group with a different name → `403 groups_admin_only`; with the same name → 200 and nothing changes; `_default` → 200.
- `test_group_requests_left_from_before_are_closed_once`: seed one `pending` group and one approved group with `pending_name`; call `approval_routes.close_group_requests(slug)` (or trigger it through `GET /api/v1/groups/summary`) → the pending group is `deleted` with `previous_status == "approved"` and `reason == "request_closed"`, the rename's `pending_name` is gone and its name unchanged; a second call changes nothing; `POST /groups/{id}/restore` makes the first `approved`.
- `test_the_old_group_decision_route_is_gone`: `POST /api/v1/approvals/groups/{id}` → 404/405; `GET /api/v1/approvals` has no `groups` key.
- Update existing tests that make groups through the app route (`test_access_approvals.py::_put_group`, `_approve_group`, and any `grep -rln "v2/groups/\|approvals/groups" tests`): replace the helper with `_make_group(gid, name)` that calls `save_known_group({"slug": SLUG, "group_id": gid, "group_name": name, "status": "approved", "created_at": time.time()})` and `get_or_create_skill_pack(ORG, display_name="Acme")`. Delete `test_renaming_an_approved_group_waits_for_the_admin` and the group half of `test_nothing_reaches_machines_before_both_approvals` (rename to `…before_the_release`).

Cloud code:
1. `api/admin_routes.py`:
   - `POST /groups` body `{name: str ≤ 60}`: strip; empty → `400 group_name_required`; clash (`name_key` against `list_known_groups(slug)` where `group_status != "deleted"`) → `409 group_name_taken`; `get_or_create_skill_pack(principal.workspace_id, display_name=principal.workspace_name or slug)` if `get_skill_pack` is `None` (what `put_group` did on first call); `save_known_group({"slug", "group_id": str(uuid.uuid4()), "group_name": name, "status": "approved", "created_at", "submitted_by": principal.user_id})`; audit `group_created`; answer `{group_id, name}`.
   - `PATCH /groups/{group_id}` body `{name}`: same checks (excluding itself); `404 group_not_found`; `410 group_deleted` for a deleted group; set `group_name`, drop any `pending_name`; audit `group_renamed`; answer `{group_id, name}`.
2. `api/release_routes.py::_skill_dir_group`: if the group row has `dir_name`, return it; else compute as today and, when the name is known, save it into the row (`save_known_group({**row, "dir_name": value})`). One-time and lazy, so skills already on computers keep their folder.
3. `api/release_routes.py::put_group`: keep the route for older apps. New body of the logic after `gid = _validate_slug(group_id)`: `_default` → behave as today (create approved if missing). Row missing → `403 groups_admin_only`. Row deleted → `410 group_deleted` (as today). `name` differs from `group_name` → `403 groups_admin_only`. Otherwise answer the row unchanged. Delete the creator `grant(...)` and the pending/rename branches. Docstring: "The app no longer makes or renames groups (owner decision 2026-12-06); an older app still calls this for every local group, so an unchanged name answers quietly."
4. `api/approval_routes.py`: delete `post_group_decision` and `GroupDecisionBody`; `get_approvals` drops `groups` and counts only versions. Add `close_group_requests(slug)`: for each known group with `status == "pending"` → `status = "deleted"`, `previous_status = "approved"`, `reason = "request_closed"`, `deleted_at = time.time()`; with `pending_name` → drop it. Call it once per workspace from `access.ensure_migrated`-style guard: settings key `groups_d5_at` in `access.get_settings`; run it at the start of `GET /groups/summary` and `GET /workflows/v2/groups` (cheap after the first time). Never approve a request silently.
5. `services/access.py::groups_for_email`: no change (approved groups only matter; deleted ones are already dropped by `list_known_groups` status checks in the org-admin branch).
6. `api/errors.py`: `"groups_admin_only": "Only your admin can add or rename groups, on the Conxa website."`, `"group_name_taken": "A group with this name already exists."`, `"group_name_required": "Please give the group a name."`.

App code (`conxa-builder/`):
1. `packages/conxa-core/conxa_core/storage/group_store.py::create_group(name, workspace_id="", group_id="")`: use `group_id` when given (for pulled groups); slug rule unchanged.
2. New `conxa-builder/python/conxa_compile/shared_groups.py` (or a function next to `pull_group_apps` in `shared_google.py`, matching its style):
   ```python
   def pull_groups(cloud_json, workspace_id: str) -> int:
       """The company's groups, made by the admin on the website, become this computer's groups. Returns how many changed.
       A group the admin deleted is marked deleted here; a local group the cloud does not know is left alone."""
   ```
   Read `GET /api/v1/workflows/{generation}/groups` (the builder sees groups it holds `view` on). For each approved group: missing locally → `create_group(name, workspace_id, group_id=gid)`; local name differs → set the local name and save (a website rename); set `cloud_status = "approved"`. For `deleted` → `cloud_status = "deleted"`. Call it in `handlers/cloud_sync.py` right before `shared_google.pull_group_apps(self._cloud_json)` (line ~100), so a new group also gets its company app list.
3. `handlers/groups.py`:
   - Delete `_sync_group_to_cloud` and its calls in `cmd_list_groups`, `cmd_create_group`, `cmd_rename_group` (the app no longer pushes groups; the pull above replaces it).
   - `cmd_create_group`: only `payload.get("practice") is True` may create, and only a local group (used by the tour, F19). Anything else → `_CommandError("groups_admin_only", "Only your admin can add or rename groups, on the Conxa website.")`.
   - `cmd_rename_group`: always `groups_admin_only` with the same sentence.
   - `cmd_list_groups`: the `cloud_pending_name` field goes. It stays as an internal command (the run gate and sign-in code read group apps), not a screen.
4. Renderer (`electron/renderer/src/`) — **no group UI for people anywhere** (owner, 2026-12-06): people in the app only sign in and add workflows; Conxa works out the sign-ins a workflow needs itself.
   - Delete the group list and group page screens and their routes and nav entries (grep the router for `fetchGroups`/`fetchGroup` callers and `GroupMenu`), `components/NewGroupDialog.tsx`, `components/GroupMenu.tsx`, and every button that opens them. `api/groupsApi.ts` keeps only what non-screen code still calls (the group-app sign-in commands used by the run gate and sign-in cards; `createGroup(name, { practice: true })` for `components/tour/TourLayer.tsx`); delete `renameGroup`, `deleteGroup`, `addGroupApp`/`updateGroupApp`/`removeGroupApp` if no non-screen caller remains.
   - Workflows are listed flat (no group headings, no group chip). Remove every "Waiting for your admin's OK" group wording (grep `cloud_pending_name`, `cloud_status`).
   - Sign-ins: a workflow's needed sign-ins come from the apps it visited (`apps_for_workflow`, `unclaimed_hosts`) and are asked by the existing per-workflow sign-in card and run gate (`SignInCard`, `RunGateDialog`). Before deleting the group page, grep for any sign-in step that is reachable **only** from it (adding an app, starting a group app sign-in) and move its entry point to the workflow's sign-in card. If one cannot move without new design, stop and report it to the owner; do not keep a group screen.
   - Which group a new workflow is in (no picker): the app sets it to the person's build group when `/me` `build_groups` has exactly one; with several or none it leaves it empty (`_default`). Release then needs a group: `POST /workflows/v2/releases/{v}/release` and C-4-style release from the release-waiting card accept an optional `group_id` body field (admin only, must be an approved group, `409 group_required` when the version has none and none is given); `release_version` writes it as the row's `group_id` before the existing check. The website release-waiting card shows a "Which group gets it?" select only when the version has no group (frontend plan line added).
   - Drafts made in a group the admin never approved (made before this ships) stay on that computer; they are submitted with an empty group as above, so the admin picks the group at release. Nothing is lost and nothing needs a group UI.
5. Chat: `grep -n "group" conxa-builder/python/conxa_compile/conversation/actions.py conxa-builder/electron/renderer/src/lib/actions.ts` — today no create/rename-group action exists there (checked 2026-12-06); if the implementor finds one, remove it from both files together.
6. `backend.py::_entitlement_error_message` and `lib/errorMessages.ts`: add `groups_admin_only`.
7. App tests (`conxa-builder` Python tests; grep `cmd_create_group` in tests): `test_creating_a_group_in_the_app_is_refused_except_the_practice_group`, `test_pull_groups_adds_renames_and_marks_deleted` (fake `cloud_json`), `test_the_app_never_sends_a_group_to_the_cloud` (fake `_cloud_json` records calls; `cmd_list_groups` makes no `PUT …/groups/`), `test_a_new_workflow_takes_the_only_build_group`, `test_a_new_workflow_has_no_group_when_there_are_several`. Cloud: `test_release_needs_a_group_when_the_version_has_none` (`409 group_required`; with an approved `group_id` → released into it; app token → 403). Renderer: `grep -rn "NewGroupDialog\|GroupMenu\|renameGroup" src` → nothing.

Shipping order: cloud first (old apps get `403 groups_admin_only` on a new group, and their unchanged groups keep answering 200), then the app. Old unapproved group requests are closed at ship time as deleted (restorable by the admin), never approved (owner, 2026-12-06).

### T3 The failure record and plain words (B.3)

**Invariants touched:** "A run sends the cloud only an audit line"; "a usage report carries codes and counts only (`tracker.js::reportFields`)". Only a code, a step index, a run id, a time and a trigger go up. "No AI while a task runs": the words are templates.

Tests first:
- `tests/test_ai_fixes.py::test_a_fix_keeps_the_failure_code_and_its_kind`: post with `failure={"code": "selector_missing", "step_index": 1, "run_id": "r_1", "at": 1700000000000, "trigger": "manual"}` → version row `ai_fix.failure == {..., "type": "element_moved"}`.
- `…::test_a_failure_with_text_in_it_is_refused`: `code: "Click here"`, `run_id: "a b"`, `trigger: "boss"`, `step_index: 999` → `422`.
- `tests/test_failure_words.py` (new): `test_every_kind_has_three_sentences` (loop `failure_types._KINDS` + `website_fault` + `unknown`); `test_no_page_text_can_reach_the_words` (snapshot steps whose `intent` is `"click_https://evil.example/x"`, `"type_ravi@firm.in"`, `"click_invoice_4251234"`, `"fill_secret"` → the step name is generic, the sentences contain none of `://`, `@`, `4251234`); `test_a_fix_without_a_failure_record_gets_safe_sentences`; `test_step_names_match_the_app_run_log` (same inputs through `conxa_compile.plain_log.line_for` and `conxa_core.step_words.step_title` give the same text for click/fill/select/upload/extract).

Code:
1. New `packages/conxa-core/conxa_core/step_words.py`:
   ```python
   GENERIC = {"fill": "Filling in a field", "type": "Filling in a field", "select": "Choosing an option",
              "upload": "Uploading a file", "extract": "Reading a value"}
   def humanize(intent: str) -> str
   def step_title(step: dict) -> str   # GENERIC[type] or humanize(intent) or "A step"; "A step" when the result has '@', '://' or 4+ digits in a row; cut to 60 chars at a word
   ```
   `conxa-builder/python/conxa_compile/plain_log.py`: import `GENERIC as _GENERIC, humanize` from it (delete the local copies). Behaviour unchanged.
2. `backend/app/api/ai_fix_routes.py`: add
   ```python
   class FailureBody(BaseModel):
       code: str = Field(..., pattern=r"^[a-z0-9_]{1,40}$")
       step_index: int = Field(..., ge=0)
       run_id: str = Field(default="", pattern=r"^[A-Za-z0-9_-]{0,64}$")
       at: int = Field(default=0, ge=0)
       trigger: Literal["manual", "chat", "scheduled", "list"] | None = None
   ```
   `AiFixBody.failure: FailureBody | None = None`. After the guard passes: if `failure.step_index >= len(live_steps)` → `422 ai_fix_failure_step_out_of_range`. Store `history["ai_fix"]["failure"] = {**failure.model_dump(), "type": failure_types.kind_of(failure.code)}` (absent when no `failure`). Add `"failure_code"` to the `ai_fix_submitted` audit metadata.
3. New `backend/app/services/failure_words.py`:
   ```python
   WORDS: dict[str, tuple[str, str]]   # kind -> (what failed, why)
   def step_name(slug, skill_slug, version, index) -> str   # read_release_snapshot -> execution.json steps[index] -> step_title; "A step" on any miss
   def sentences(slug, skill_slug, row: dict, person: str) -> dict[str, str]   # what_broke, why, how_fixed
   ```
   The table (exact words; one sentence each):

   | kind | what failed (after "Step {n}, “{name}”, stopped.") | why |
   |---|---|---|
   | element_moved | The button or field could not be found on the page. | The website moved or renamed it. This is a change on their side, not on yours. |
   | popup | A message box appeared that the workflow did not expect. | The website showed a new message or question. |
   | sign_in | The saved sign-in had run out. | Websites end sign-ins after a while. The workflow itself is fine. |
   | wrong_tab | The page it needed was not open. | The website opened or closed a tab differently from before. |
   | slow_or_unreachable | The page took too long to load. | The website was slow or did not answer. |
   | layout | The page looked different from when it was taught. | The website changed how this page is laid out. |
   | unconfirmed | Conxa could not confirm the step worked. | The page did not show its usual sign that the step finished. |
   | input | A value given for this run did not fit. | The value did not match what the website expected. |
   | ambiguous | More than one item on the page matched. | The website now shows several similar items. |
   | not_found | Something the workflow looks for was not on the page. | The website removed or renamed it. |
   | file_not_downloaded | The file did not download. | The website did not send the file as it did before. |
   | unanswered | A question was not answered in time. | The run waited for a person and nobody answered. |
   | human_check | The website asked to prove a person is there. | Websites sometimes ask this. A person has to do it. |
   | stopped_by_person | Someone stopped the run. | A person chose to stop it. |
   | website_fault | The website showed an error. | The website had a problem on its side. |
   | unknown | The step could not finish. | Conxa could not tell why. |

   - `what_broke` = `f"Step {i+1}, “{name}”, stopped. {what}"` with `i` = `failure.step_index`, name from the **base** version's snapshot (`ai_fix.base_version`).
   - No `failure` block: `what_broke` = `f"Step {first+1}, “{name}”, needed a repair."`, `why` = "This fix was sent before Conxa recorded why runs stop."
   - `how_fixed` = `f"An AI finished the run for {person}, with their OK, and repaired step {first+1}."` (or `steps {first+1} to {last+1}`) `+ f" It changed {last-first+1} step(s)."` The model name is **not** in the sentence (Details only). `person` = `published_by.name` or the part of the email before `@`.
4. App: `cmd_ai_fix_submit` forwards `payload["failure"]` when it is a dict, keeping only `code`, `step_index`, `run_id`, `at`, `trigger` and only if `code` matches `^[a-z0-9_]{1,40}$`. The renderer caller is LF-6 (F1); add a line to TODO.md LF-6: "send the failed run's code, step, run id, time and trigger with the fix (`failure`)".

### T4 Fixes service, fix actions and their audit lines (B.4 `/fixes`, B.5, B.8)

**Invariants touched:** "Nothing is released without the admin" (every action is `require_admin`); "a submitted version number is never overwritten" (no new versions here); "A fix reaches others only through `POST …/ai-fixes` … the admin releases it" (deploy = the existing release path); "The admin decides … AI fixes included".

Fix id: `f"{skill_slug}@{version}"`. Parse with `rsplit("@", 1)`; anything else → `404 fix_not_found`.

Stored additions (on the version row, `ai_fix` block): `deployed_at`, `deployed_by` (`{user_id, name}`), `rolled_back_at`, `rolled_back_by`, `rejected_at`, `snoozed_until`. Also every release stamps `released_at` on the row (`release_version`).

Tests first (`tests/test_fixes.py`, new; build a live skill with `_live_skill()`-style helpers and post a fix like `test_ai_fixes.py`):
- `test_a_waiting_fix_is_listed_with_its_three_sentences_and_computer_count` (two people with run on the group signed in on `m1`, `m2` → `computers == 2`).
- `test_deploy_releases_it_and_writes_the_admins_sentence_in_the_audit` (`ai_fix_released` with `approver` = admin user id, `reason` = the body text; notice `fix_deployed`; `outcome == "deployed"`; `can_undo`).
- `test_undo_rolls_back_to_the_version_before_the_fix` (stable == base_version; audit `ai_fix_rolled_back`; notice `fix_rolled_back`; `outcome == "rolled_back"`).
- `test_reject_closes_it_and_the_live_version_does_not_move` (audit `ai_fix_rejected`).
- `test_not_now_hides_it_from_the_dashboard_for_a_day_and_keeps_it_in_waiting` (C-2 `items` lacks it, `counts.fixes_waiting` has it, `GET /fixes?status=waiting` has it; after `time.time` + 86401 s it is back in `items`).
- `test_fix_actions_are_admin_only` (studio token → 403 on all four; dashboard member → 403).
- `test_a_reason_longer_than_300_characters_is_refused` (422).
- `test_an_old_auto_deployed_fix_reads_deployed_automatically` (row with `ai_fix.allowed_by == "auto"`, `status == "published"`).
- `test_history_totals_count_held_and_rolled_back` (tracking records on the fix version: first completed run ok → held).
- `test_the_same_rules_hold_through_the_old_release_routes`: releasing a fix row through `POST /workflows/v2/releases/{v}/release` also writes `ai_fix_released` and stamps `deployed_at` (the stamp lives in `release_version`, not in the wrapper).

Code:
1. `api/release_routes.py`:
   - `release_version`: set `target_row["released_at"] = time.time()`; if `target_row.get("origin") == "ai_fix"`: stamp `ai_fix.deployed_at`/`deployed_by`, audit `ai_fix_released` `{skill_slug, version, approver: principal.user_id, reason}` and `notices.add(ws, "fix_deployed", f"A fix for {name} was deployed.", f"/workflows/{group}/{skill}?tab=versions", "")`. Add a keyword `reason: str = ""` to `release_version`.
   - Extract the body of `post_release_rollback` after the admin check into `rollback_version(principal, slug, skill_slug, version, reason="")`; the route calls it. Inside, before moving the pointer: `current_row = _version_row(slug, skill_slug, current_stable_version)`; if it is an `ai_fix` row, stamp `rolled_back_at/by`, audit `ai_fix_rolled_back` `{skill_slug, from, to, reason}`, notice `fix_rolled_back`.
   - `post_release_reject`: if the row is `ai_fix`, also audit `ai_fix_rejected` `{skill_slug, version, reason}` and stamp `rejected_at`.
2. New `backend/app/services/fixes.py`:
   ```python
   def fix_id(skill_slug: str, version: str) -> str
   def parse(fix_id: str) -> tuple[str, str]
   def outcome(row: dict) -> str | None        # ready->waiting, rejected->rejected, published->rolled_back|deployed; superseded/withdrawn->None (not listed)
   def card(principal, slug, known: dict, row: dict, stable: str | None, records: list | None) -> dict   # the Fix shape (C-3)
   def list_fixes(principal, *, status, workflow, group, outcome, range_value) -> dict
   def computers_in_group(workspace_id: str, group_id: str) -> int   # install_ids whose token person has "run" on group_id (admin tokens count)
   def snooze(principal, fix_id) -> dict
   ```
   `card` fields: `group_id` = `row.group_id` or the known row's `released_group_id`; `group_name` from `get_known_group`; `allowed_by` = `published_by` `{email, name}`; `failure_run_id`; `words` = `failure_words.sentences`; `steps_changed` = `last-first+1`; `computers`; `held` = `None` unless deployed, else `{worked, runs}` over tracking records with `summary.workflow_id == skill_slug` and `summary.workflow_ver == version` and time ≥ `deployed_at`; `decided_at`/`decided_by` from the stamps (old `allowed_by == "auto"` → `"Automatic (old setting)"`); `can_undo` = outcome `deployed` and stable == version and the base row's `status == "published"`; `technical` = `{first_step, last_step, model, ai_source, failure_type, failure_step_index, failure_code}`.
   Waiting list order: newest first. History: newest decision first; `range` filters on `decided_at`.
   Records: `tracking._visible_run_records(principal)` only when a history card needs `held` (read once per request).
3. `api/admin_routes.py`: the five routes. Wrappers: deploy → `release_version(principal, slug, skill, version, reason=body.reason)`; undo → `rollback_version(principal, slug, skill, row["ai_fix"]["base_version"], reason=…)` (only when `can_undo`, else `409 fix_cannot_be_undone`); reject → `_close_submission(..., "rejected", reason=body.reason, reviewed_by=…, reviewed_at=…)` + the audit lines from step 1; snooze → `ai_fix.snoozed_until = time.time() + 86400`. Each answers the fresh `card`. Admin and `_require_not_archived` checks come from the reused functions.
4. Deploy "to N computers": the count is `computers_in_group`; nothing is pushed (computers pick it up at their next sync through `runtime/sync.js`).

### T5 Fleet health and the attention list (B.4, C-1, C-2)

**Invariants touched:** "Never claim 100% reliable" (states measured from counts, no promise words in sentences); "Ask, don't guess" (nothing here decides for anyone).

New `backend/app/services/fleet.py`:
```python
TARGET_PCT, FLOOR_PCT, MIN_RUNS = 95, 85, 10          # owner decision D4
NEEDS_PERSON = {"popup", "sign_in", "unanswered", "human_check", "ambiguous", "stopped_by_person"}
FAILING_FAILS_24H = 3
RUN_WAITING_MAX_H = 12                                 # the scheduled wait cap (TRD 16.x)

def classify(record) -> str | None      # "worked" (status ok) | "needed_person" (fail, kind_of(failure_code) in NEEDS_PERSON) | "failed" (other fail) | None (running/abandoned: not counted)
def counts(records) -> dict             # runs, worked, needed_person, failed
def series(records, range_value) -> list  # buckets from tracking_analytics.range_spec granularity: {t, runs, worked, needed_person, failed}
def workflow_word(records_for_one, now_ms) -> str   # failing | slipping | healthy | (no runs -> "healthy" with runs 0)
def fleet(principal, range_value) -> dict           # C-1
def attention(principal, range_value, counts_only) -> dict   # C-2
def workflow_rows(principal, group, range_value) -> dict     # C-6
def group_summary(principal, range_value) -> dict            # C-5
def honest_numbers(principal, skill_slug, current_records) -> dict   # C-7
def workflow_runs(principal, skill_slug, …) -> dict          # C-8
```
Rules (code, not words):
- `workflow_word`: **failing** = in the last 24 h at least 3 `failed` runs **and** the newest completed run is `failed`, or (≥ 10 runs in range and success < 85 %); **slipping** = ≥ 10 runs and success < 95 %; else **healthy**.
- Fleet `judged` = runs ≥ 10. `state`: **trouble** if any `workflow_failing` item, or (judged and success < 85 %); else **needs_you** if any item; else **all_good**. `success` = worked / runs.
- `computers_online` / `computers_total` from `agent_auth.computers` (T0.2): online = seen within 20 min.
- Attention kinds and severity (lower = more urgent; order by severity, then oldest `since` first):

  | kind | severity | open when | closes when |
  |---|---|---|---|
  | `ai_fix_waiting` | 1 | version row `origin == ai_fix`, `status == ready`, `snoozed_until` < now (snoozed ones are left out of `items`, kept in `counts`) | decided |
  | `workflow_failing` | 2 | `workflow_word == failing` and no `ai_fix_waiting` for it; `count` = failed runs in 24 h | a later run worked, or a fix is waiting |
  | `run_waiting` | 3 | audit event `run_waiting` (current + previous month, `saas.audit_month`) keyed by `schedule_id` or `run_id`, no later `run_finished\|run_done\|run_failed\|run_stopped\|run_resumed` with that key, and younger than 12 h; `person` from the event's `user_id` via the roster | a later end event, or 12 h passed |
  | `release_waiting` | 4 | version row `status == ready`, origin not `ai_fix`, skill not archived; `person` = `published_by` | released, rejected or withdrawn |
  | `sign_in_expired` | 5 | newest completed run of a workflow failed with kind `sign_in` and nothing worked after it | a later run worked |
  | `success_below_target` | 5 (after `sign_in_expired`) | judged and 85 % ≤ success < 95 % and no other item | success back ≥ 95 % |

  There is no `group_waiting` item (D5). `id` = `f"{kind}:{key}"` (key = fix id, skill slug, schedule/run id). `counts` = `{fixes_waiting, releases_waiting}` from version rows only (no run records), so `counts_only=1` never reads runs.
- Run records: `tracking._visible_run_records(principal)` (already honours plan retention). Both C-1 and C-2 on the same page read it: memoise per `(workspace_id)` for 30 s in a module dict. shortcut comment: "per-process 30 s memo; move to a shared cache if several backend workers run".
- **No ops-tier gate** on these routes (F15). Set Free `analytics_retention_days` to 7 in `PLAN_LIMITS`; test `test_free_plan_keeps_seven_days_of_runs` (a run 6 days old counts, 8 days old does not). Check `cashfree_routes.py:90` and the pricing text that print retention still read right.
- Notices: `events_routes.post_events`: when a new `run_waiting` event is kept, also `notices.add(ws, "run_waiting", f"{name} has waited for a person for over an hour.", f"/workflows/{group}/{skill}?tab=runs", f"run_waiting:{key}")` (`name`/`group` from the known skill row for `fields.skill`; if unknown, "A workflow").

Tests first (`tests/test_fleet.py`, new; seed tracking with `db_set(f"tracking/{slug}", run_id, [batch])` where batch = `{"workspace_id": ORG, "run_id", "workflow_id": skill, "workflow_ver", "uid": install, "server_ts", "events": [{"e": "wf_start", "ts"}, {"e": "wf_ok"|"wf_fail", "fc": code, "fsi": n, "dur": 1}]}`; check `_batches_for_principal` for the exact fields it filters on before writing the helper):
- `test_state_thresholds`: 100 runs 96 ok → all_good; 90 ok → needs_you with one `success_below_target`; 80 ok → trouble; 9 runs 0 ok → not judged, never trouble from the rate.
- `test_needed_a_person_is_counted_apart_from_failed` (`fc: "fork_decision_needed"` → needed_person; `"selector_missing"` → failed).
- `test_attention_order_is_fix_then_failing_then_waiting_then_release`; `test_no_group_request_ever_appears` (a seeded `pending` group gives no item).
- `test_an_item_disappears_when_its_cause_is_resolved` (release the waiting version → `release_waiting` gone; a later ok run → `workflow_failing` gone; a later `run_finished` → `run_waiting` gone).
- `test_counts_only_reads_no_runs` (monkeypatch `_visible_run_records` to raise; `?counts_only=1` still 200).
- `test_admin_routes_refuse_app_tokens` (parametrised over every new GET/POST in §3.3 with a studio token → 403).
- `test_no_payload_carries_page_text` (contract test): seed hostile strings in step intents, failure codes refused at ingest, run batches with extra fields `{"label": "Pay ₹4,25,000 to ravi@firm.in", "url": "https://bank.example/x"}`; call C-1, C-2, C-3, C-5, C-6, C-7, C-8, C-14, C-16; assert none of `ravi@firm.in`, `https://`, `4,25,000` is in any response text.

### T6 Approvals: people and access (B.6, B.7, C-10 … C-13)

**Invariants touched:** "Roles and group permissions come from `services/access.py`"; "permissions follow a skill's `released_group_id`" (unchanged: sync still reads `groups_for_email` and `released_group_id`); "A revoked agent sign-in is answered with an empty skill list" (removing a group drops only that group's workflows from the delta). There is **no seat check** (T0.2).

Model (no new storage): a person's access stays in the existing `group_access` rows. Presets: `RUN_PERMS = ["view", "run"]`, `BUILD_PERMS = ["view", "create", "edit", "submit", "run"]`. Derived: `run_groups` = groups where the person has `run`; `build_groups` = groups where they have `create`. `roles.builder` = `bool(build_groups)`, `roles.runner` = `bool(run_groups)` — recomputed by `sync_roles` after every change, so `groups_for_email`, `can_chat`, `can_build`, `require_builder` keep working unchanged. `_default` (every builder's private group) is never listed as a choice and never written by these routes.

Tests first (`tests/test_people_v2.py`, new; rename helper `_invite` in `test_access_approvals.py` to the new body and fix its callers):
- `test_inviting_needs_a_name_an_email_and_at_least_one_group` (400 `role_required` when both lists empty; 422 blank names; 404 `group_not_found`).
- `test_build_adds_the_group_to_run` (body `build_groups=[SALES], run_groups=[]` → person `run_groups == [SALES]`, `can_build` true in the app's `/me`).
- `test_build_none_hides_the_builder_and_the_cloud_refuses_builder_calls` (`can_build` false; `GET /workflows/name-check` and a publish → 403).
- `test_an_email_already_on_the_roster_is_refused` (`409 email_exists`); `test_an_admins_email_is_refused` (`409 email_is_admin`).
- `test_an_email_that_already_has_a_sign_in_is_added_without_an_email` (monkeypatch `clerk_api.find_user_id` → "u_x"; `invite_sent` false; 200).
- `test_the_confirm_sentence_is_kept_in_the_audit` (`person_invite` metadata `reason` == body `confirm_text`).
- `test_changing_access_replaces_both_lists` (PATCH → old group dropped; `group_access_change`/`person_update` audit with `reason`).
- Group sidebar: `test_add_as_run`, `test_add_as_run_and_build`, `test_build_off_keeps_run`, `test_remove_drops_only_that_groups_workflows_from_the_sync_answer` (two groups, two released skills, PUT role `none` on one → delta lists only the other), `test_an_app_token_cannot_change_access`, `test_the_access_sentence_is_kept`.
- `test_people_list_filters_by_status_and_shows_last_seen` (`last_seen` = newest machine-token `last_seen`, ms).
- D6: `test_the_admins_own_row_cannot_be_removed_or_have_groups_changed`: `POST /people/{admin}/revoke` → `409 cannot_revoke_admin` (exists); `PATCH /people/{admin}` with groups → `409 cannot_change_admin`; `PUT /groups/{g}/access/{admin}` → `409 cannot_change_admin`. The admin row comes first in `GET /people` with `is_admin: true`, `run_groups`/`build_groups` = every approved group.

Code:
1. `services/access.py`:
   ```python
   RUN_PERMS = ["view", "run"]
   BUILD_PERMS = ["view", "create", "edit", "submit", "run"]
   def person_groups(workspace_id, email) -> tuple[list[str], list[str]]      # (run_groups, build_groups), _default excluded
   def set_person_groups(principal, email, run_groups, build_groups) -> None   # every known, non-deleted group: build -> BUILD_PERMS, run -> RUN_PERMS, else drop the member; one lock per group (reuse grant's lock name)
   def set_member_role(principal, group_id, email, role) -> None               # 'run' | 'build' | 'none' on one group
   def sync_roles(workspace_id, email) -> None                                 # roles from group rows; skip org_admin rows
   def person_view(workspace_id, row) -> dict                                  # PersonV2
   def check_groups(workspace_id, ids) -> None                                 # 404 group_not_found unless every id is a known group with status approved
   ```
   `invite(principal, email, *, first_name, last_name, run_groups, build_groups, reason)` replaces the old signature: validate (`check_groups`, non-empty, `is_admin_email` → 409, live row exists → `409 email_exists`, revoked row → re-open as invited), `run_groups = sorted(set(run_groups) | set(build_groups))`, save row with `first_name`, `last_name`, `name = f"{first} {last}"`, `set_person_groups`, `sync_roles`, `_send_invite` (unchanged; now reads the synced `roles.builder`), audit `person_invite` `{run_groups, build_groups, reason}`. `reassign` builds its call from `person_groups(old)`.
   `update_person`: accept `run_groups`/`build_groups` (both required together) → same as invite's group part; audit `person_update` with `reason`. An `org_admin` row with group fields, or `set_member_role` on one → `EntitlementError("cannot_change_admin", 409)` (D6). `GET /people` sorts the admin row first.
   `revoke` audit metadata gets `reason` (optional body).
   `me()`: add `run_groups`, `build_groups` from `person_groups` (org admin: every known group in both).
2. `api/people_routes.py`:
   - `PersonBody` → `{email, first_name (1–60), last_name (1–60), run_groups: list[str] (≤ 200), build_groups: list[str] (≤ 200), confirm_text: str (≤ 500)}`. Delete `roles`/`groups`/`name` from it.
   - `PersonPatch` → add `run_groups`, `build_groups`, `confirm_text`; keep `name`, `ai_monthly_limit`, `channel_limits`.
   - `GET /people?status=` → `{"people": [person_view(...)]}` filtered; revoked people are not listed.
   - `POST /people/{email}/revoke` accepts optional `{confirm_text}`.
   - `GET /groups/{group_id}/access` → `{"members": [{email, name, role: "build" if "create" in perms else "run", last_run_at}]}`, org-admin rows excluded; `last_run_at` = newest audit `run_started`/`run_finished` (current + previous month) whose `user_id` is that person and whose `skill` is a skill with `released_group_id == group_id`, × 1000, else `null`.
   - New `PUT /groups/{group_id}/access/{email}` body `{role: Literal["run","build","none"], confirm_text: str ≤ 500}` → `set_member_role`, `sync_roles`, audit `group_access_change` `{email, role, reason}` → the GET shape. Unknown person → `404 person_not_found`.
   - Keep the old `PUT /groups/{group_id}/access` (whole map) and add `sync_roles` for each email in it.
3. Builder gates (B.6 "the server rejects…"): already true — `check_builder` + `check_group_perm(..., "create"/"submit")` in `publish_routes`, `studio_sync_routes`, `workflow_routes.get_name_check`. Only add tests (above). Test-approve is `publish` (Approve = sign-off + submit).

### T7 Workflows pages data (C-5 … C-9; groups themselves are T2)

Tests first (`tests/test_workflow_pages.py`, new): `test_group_summary_words_and_counts`, `test_workflow_rows_flag_waiting_release_and_fix_waiting`, `test_workflow_summary_is_not_shadowed_by_the_workflow_id_route` (GET `/api/v1/workflows/summary` answers the summary shape), `test_runs_tab_names_the_person_from_the_computer` (token on `install_id` m1 for RIA, run batch `uid: "m1"` → `person.email == RIA`), `test_runs_filter_by_result`, `test_honest_numbers_never_invent_wrong_actions` (`wrong_actions is None`), `test_versions_list_marks_ai_fixes` (C-9 `origin`, `fix_id`).

Code:
1. C-5 `group_summary`: groups from `list_known_groups(slug)` (deleted shown only with `status: "deleted"`), `word` = failing if any workflow failing, needs_you if any attention item in the group, else healthy; `needs_you` = items in the group; `workflows` = non-archived known skills with `released_group_id or group_id` == group; `people` = members with `run` in `get_group_access`; `pending_name`, `requested_by` from the group row (`submitted_by`, as `approval_routes.py:74` reads it).
2. C-6 `workflow_rows` (`api/workflow_routes.py`, `@router.get("/summary")` placed **above** `@router.get("/{workflow_id}")`, admin only): per known skill: `company` = workspace slug, `word`, the four counts, `last_run_at`, `waiting_release` = ready non-fix version or null, `fix_waiting` = fix id or null, `current_version` = stable, `archived`, `computers` = `computers_in_group`, `people` = group run members.
3. C-7: `tracking_analytics.workflow_detail` adds `summary.needed_person` (from `fleet.counts`) and `honest = fleet.honest_numbers(principal, slug, current)`:
   - `worked_unchanged_rate` = ok runs with `recovered_steps == 0` ÷ completed runs that did not fail with kind `element_moved`/`layout`/`not_found`; `null` with no runs.
   - `wrong_actions` = `None` (no signal; §8 answer 4).
   - `time_to_fix_ms` = median of `deployed_at − failure.at` over this workflow's fixes deployed in range with a `failure.at`; else `null`.
   - `fix_held_rate` = held ÷ deployed fixes in range (held as in T4); `null` if none.
   - `by_kind` = for each kind seen: `person` = needed-a-person runs of that kind, `ai` = deployed fixes with that `failure.type`, `rules` = Tier A recovered steps in runs that worked, put **only** on `element_moved` (`step_recovery_paths`, tier "Tier A").
   - `older_runs_unrecorded` = any completed failed run with no `failure_code`.
4. C-8 `workflow_runs` (`@router.get("/{skill_slug}/runs")` in `workflow_routes.py`, admin only): from the memoised records filtered on `summary.workflow_id == skill_slug` and range; `person` via `agent_auth.find_install(ws, summary.uid)` → roster name; `computer` = registration `hostname` or token `device_name`; `result` from `classify` (`running` when not completed); `stopped_at_step` = `{index: failed_step_id, name: step_name(...)}` from the run's own `workflow_ver` snapshot; `failure_type` = `kind_of(failure_code)`; cursor = last `at` (ms) as a string, page size 50.
5. C-9 `publish_routes.py:463` version rows: add `origin` (`"ai_fix"` else `"recorded"`), `made_by` (`published_by` `{email, name}`), `fix_id` (ai_fix rows only).
6. C-5 `pending_name`/`requested_by`: always empty after T2 (D5); keep the fields only if the frontend type still has them, else drop.

### T7b Impact (B.8a, C-16)

Tests first (`tests/test_impact.py`, new): `test_only_runs_that_worked_count`, `test_a_workflow_without_minutes_is_excluded_not_guessed` (no per-workflow entry → in `excluded`, totals unchanged), `test_recorded_minutes_are_found_under_either_key` (seed `per_workflow` with `"{ORG}/pay"` and `"{slug}/pay"` forms), `test_by_group_adds_up_to_the_total`, `test_monthly_series_has_six_months`.

Code:
1. `tracking_analytics.seed_recorded_baseline`: key `f"{workspace_dir_slug(workspace_id)}/{skill_slug}"` (F6). Old rows keep working through step 2.
2. New `tracking_analytics.impact(principal, range_value) -> dict`: minutes for a skill = `per_workflow.get(f"{slug}/{skill}")` or `per_workflow.get(f"{workspace_id}/{skill}")`; **never** `default_minutes`. Worked runs only. `hours` per workflow = (runs × minutes − runs × 20 s oversight) ÷ 60, floor 0 (same rule as `roi`). `value` = hours × `hourly_rate`. `hours_per_day` = hours ÷ range days. `monthly` = last 6 calendar months (UTC), same formula. `by_group` from `released_group_id`. `excluded` = skills with worked runs and no minutes.
3. Route `GET /impact` in `admin_routes.py`. Editing the rate stays `PUT /tracking/roi-assumptions` (admin).

### T8 Docs and the CLAUDE.md text (B.14)

Do after the code tasks. Exact edits:

1. **`CLAUDE.md`**, "AI fixes", second bullet → replace "and the admin releases it unless the workflow's `auto_approve_ai_fixes` (default off) is on." with "and only the admin releases it: there is no automatic approval (`POST /fixes/{id}/deploy` or the release route, admin token only)."
2. **`CLAUDE.md`**, "Access, approval and sync", add three bullets:
   - "A person's access is two lists of groups, run and build; a build group is always also a run group, and `can_build`/`can_chat` follow from them (`access.person_groups`, `sync_roles`). There are no seats: the plan limits computers, checked only at `POST /computer-sign-in` (`409 computer_limit`); a computer already signed in is never switched off by the limit."
   - "An email is an admin or an employee, never both. A browser token whose email is an employee's gets `403 employee_email` on every route (`deps.current_principal`); an app token with no company is matched to its company by its verified email (`access.home_workspace`). There is no public email lookup."
   - "Every admin route answers `403 profile_incomplete` until the company profile exists (`rbac.require_admin`); a company is created only by `POST /onboarding`."
   - "Only the admin makes, renames and deletes groups, on the website (`POST/PATCH /groups`, no approval step). The app pulls the company's groups and never creates or renames one (`403 groups_admin_only`); the only local-only group it may make is the practice group. A rename keeps `group_id` and the computer folder (`dir_name`)."
   Also, in "Access, approval and sync", remove any wording that a new group or rename waits for the admin's approval (grep `CLAUDE.md` for "group" first).
3. **`docs/Security.md`**: SG-33 — delete "`PUT .../ai-fix-policy`" and any auto-approve clause; status line adds "no automatic approval (2026-12-…)". New **SG-34 Employee email gate**: what is refused, that the check runs after Clerk verifies the email, that no lookup endpoint exists (enumeration), that `home_workspace` trusts the primary verified email (Clerk email verification must stay on). New **SG-35 In-app password** (only if T0.5 passed): password goes app → Clerk FAPI over HTTPS, never to Conxa, never logged, not kept.
4. **`docs/TRD.md`** §16 group approval removed (groups are admin-made on the website, app pulls them, `groups_admin_only`, the `dir_name` freeze), §16.1 (roles: run/build lists, no seats), §16.2 (Licences → "Computers"), §16.5 (limit at sign-in, `not_invited`, home workspace), new §16.y "Admin dashboard data" (fleet rules and thresholds, attention kinds table, fix ids, failure record, `failure_words`), §13 recovery wording only if touched.
5. **`docs/Backend-Schema.md`**: every endpoint of §3.3 with shapes; the `ai_fix.failure` block and stamps; `released_at`; KV `person_email_index`, `onboarding_by_user`, `org_settings.profile`; notice kinds `fix_deployed`, `fix_rolled_back`, `run_waiting`, `computer_limit`; entitlement meter `computers`; known-group row: `status` loses `pending`, `pending_name` gone, new `dir_name`, deleted reason `request_closed`; removed `seats`, `machines`, `workspace_devices`, `/entitlements/machines*`, `/ai-fix-policy`, `POST /approvals/groups/{id}`, `GET /approvals` `groups`; error codes `employee_email`, `not_invited`, `email_is_admin`, `email_exists`, `group_not_found`, `group_name_taken`, `group_name_required`, `groups_admin_only`, `cannot_change_admin`, `profile_incomplete`, `computer_limit`, `fix_not_found`, `fix_cannot_be_undone`, `ai_fix_failure_step_out_of_range`.
6. **`docs/Audit-and-Control.md`**: new events `ai_fix_rejected`, `ai_fix_rolled_back`, `computer_signed_out`, `company_created`, `group_created`, `group_renamed`; `group_approve`/`group_reject` only in old lines; `reason` on `person_invite`, `person_update`, `person_revoke`, `group_access_change`, `ai_fix_released`; `ai_fix_policy` and `approver: "auto"` only in old lines.
7. **`docs/Auth-and-Updater.md`** §1.1: the spike result; the chosen variant; Clerk settings (organisation creation off, email verification on).
8. **`docs/App-Flow.md`**, **`docs/UI-UX-Brief.md`**: dashboard screens owned by the frontend plan. This plan owns the app side of D5: App-Flow author flow no longer creates or renames groups (the admin does, on the website); UI-UX-Brief Build Studio §2.3/§2.3a lose the group list, group page, "New group", "Rename" and the "Waiting for your admin's OK" group state: people see no groups (owner, 2026-12-06).
9. **`docs/Positioning-Local-First.md` §11** and **`docs/PRD.md`**: the auto-approve and seat sentences — **owner edits only** (CLAUDE.md: PRD changes only for strategy). List them for the owner; do not edit.
10. **`TODO.md`/`Done.md`**: move what is finished; add new open items: LF-6 sends `failure` (T3); "A wrong-action signal for the honest numbers" (§8 answer 4); "Clerk org/invitation live check for run-only employees resolving by email" into CLOUD-31.

---

## 6. Rule-clash check (CLAUDE.md invariants)

| Change | Invariant | How it holds |
|---|---|---|
| Fix deploy button, wrappers C-4 | "Nothing is released without the admin"; "AI fixes … admin releases it" | Every wrapper calls `require_admin`; deploy goes through `release_version`, the one release path. Auto-approve deleted (T0.1). |
| Fix words on the cloud | "A run sends the cloud only an audit line"; `reportFields` codes only | Only `code` (regex), step index, run id (regex), time, trigger go up. Sentences are templates + step names from the built snapshot through `step_title` (generic for typing steps; machine words dropped). Contract test T5. |
| Home workspace by email (T0.3) | "Roles and group permissions come from access.py, never from what a client says"; "workspace_id is the only identity key" | The server derives the workspace from the Clerk-verified email and its own roster; the client sends nothing new. `workspace_id` stays the key. |
| Employee gate | "A token with a client_id is never admin" | The gate refuses browser tokens only; app tokens still never become admin (`is_admin` needs `client == "dashboard"`). |
| In-app password | "Conxa never stores or sends a password" (TRD 16.1) | Password goes app → Clerk FAPI only, never to a Conxa server, never logged, not kept; same OAuth token with `client_id`. Only if the spike passes. |
| Computer limit at sign-in | "A computer gets workflows only through sync.js with the person's own token"; "revoked sign-in → empty list" | Sync never checks the limit; a computer over a lowered limit keeps syncing. Sign-out marks tokens revoked so the next sync empties it. |
| Group access sidebar | "Permissions follow a skill's `released_group_id`" | Unchanged; access stays per group; `allowed_group_ids` reads it fresh each sync. |
| Profile gate | "The admin is the dashboard only" | Adds a condition; never grants. `/me` and `/onboarding` stay open so the form can load. |
| Dashboard states | "Never claim 100% reliable" | Counts and thresholds only; sentences have no promise words. |
| Groups admin-only (T2) | "Nothing is released without the admin"; "permissions follow `released_group_id`" | The admin makes or renames the group, so no approval step is needed; releasing into it still needs the admin. Old pending requests are closed as deleted (restorable), never approved silently. Rename keeps `group_id`, so access and released skills do not move. |
| App pulls groups (T2) | "Studio sync moves only what `studio_sync_files.py` allows"; "A practice demo never reaches the cloud" | The pull reads names and ids from the existing groups route; Studio sync is not touched. The practice group stays local and is never pushed (the push is deleted). |
| Admin row locked (D6) | "The admin decides" | Server refuses to remove or re-scope the admin (`cannot_revoke_admin`, `cannot_change_admin`); the admin keeps every group. |
| Practice demo | "never reaches the cloud" | Untouched: no new call from practice pages. |

---

## 7. Reconciliation with `Cloud-Dashboard-UIUX-Plan.md`

Checked at the end of planning (2026-12-06). The frontend plan's contract C-1 … C-22 is adopted. Server-side amendments the frontend must take are in §3.2 (`FailureType` union, `success_below_target`, `counts_only`, `app_name` null, `wrong_actions` nullable, `trigger` nullable, C-9 and C-15 real paths, `computer_id` = `install_id`, `/me` extra fields). Its corrections §1 items 1–7 agree with this plan (alerts route, AI routes, the two computer lists, `LoginOverlay.tsx`, C-17 create and rename, no group requests, `ApiError.code`). D5–D8 match: C-17 is built in T2; C-18 is removed on the server too; §12.4 items 1–7 are covered by T2 (renderer, handlers, chat check, `groups_admin_only`, pending requests closed as deleted and restorable, sync by pull, docs in T8); D6 is enforced on the server (T6); D7 needs no endpoint; D8 is frontend only (Undo stays possible later from History while `can_undo`). Its §4.2 "`proxy.ts` add `/employee-email`" and §10.4 welcome page are consistent with F4 (no webhook). One addition for the frontend: when `/me` answers `profile_complete: false` for a signed-in admin **with** an organisation (an existing company, F12), show the company form inside `(protected)/layout.tsx`; `proxy.ts` sends people with an organisation away from `/onboarding`, so that route alone cannot serve them.

---

## 8. Owner answers (2026-12-06, final)

1. Computer limits: 1 / 3 / 10 / 25 (Free, Starter, Pro, Enterprise) stay as the config defaults (`SKILL_PLAN_COMPUTERS`).
2. Existing companies fill the company form once: yes (T0.4 as written).
3. Free plan keeps 7 days of run history, as config (`PLAN_LIMITS` free `analytics_retention_days: 7`; T5).
4. "Not measured yet" for wrong actions: yes.
5. An employee in two companies opens the most recently added company, no switch: yes.
6. PRD and Positioning rewording: the owner does it; do not edit those files.
7. People can never make groups; only the admin can. Old unapproved group requests close at ship time (the admin can restore one); never auto-approve. People in the app only sign in and add workflows; Conxa works out the sign-ins itself; there is no group UI for people anywhere (T2 renderer step 4).

No open questions remain. One item to confirm while building: if any sign-in step is reachable only from the app's group page, T2 says to stop and report it rather than keep a group screen.

---

*Not checked in this plan:* the Clerk native sign-in API details (the spike checks them); whether Clerk OAuth tokens of organisation members carry `org_id` when no organisation is active (the home-workspace lookup covers both cases); `_batches_for_principal` field names for test seeding (read it before writing the helper).
