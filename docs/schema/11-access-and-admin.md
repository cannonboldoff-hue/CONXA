# 11. Access, Approval, Usage and Sync

## KV namespaces
`{ws}` is the workspace folder name.

| Namespace | Key | Holds |
|---|---|---|
| `org_people__{ws}` | email | roster row: roles, status, `ai_monthly_limit`, `channel_limits` |
| `org_person_by_user__{ws}` | user id | email |
| `group_access__{ws}` | group id | `{members:{email:[perms]}}` |
| `org_settings` | ws | `migrated_at`, `profile`, `channel_limits`, `sync_mode`, `bucket` |
| `skillpack_known_groups` (extended) | `{slug}:{group}` | `status`, `dir_name`, `reason`, `rev` |
| version rows (extended) | | `status` adds `rejected`, `withdrawn`, `superseded`; `workflow_id` |
| `agent_tokens` | token hash | one signed-in computer: person, install id, app version, last seen |
| `person_email_index` | email | which companies this email belongs to, and whether as admin |
| `ai_usage__{ws}` | `{period}\|{person}` | `by_channel`, `by_workflow`, `by_group` |
| `compile_usage__{ws}` | reservation id | per-compile token record |
| `studio_bundle__{ws}`, `studio_file__{ws}` | bundle id, sha256 | sync |

## Endpoints (under `/api/v1`)
- Any signed-in: `GET /me` (also `can_chat`, `can_build`, `build_group_ids`).
- Signed-in app (2026-12-05): `POST /computer-sign-in` `{install_id, device_name}` returns `{workspace_id, email, token, plan, sync_endpoint, tracking}`; `plan` is `{plan, active, paid_until}` (epoch seconds or null), also added to every skill-pack delta. Signing in again on the same computer replaces that computer's token. A person with no run permission gets a token and an empty skill list; a revoked person is refused (401).
- Admin (dashboard): `GET|POST /people`, `PATCH /people/{email}`, `POST /people/{email}/revoke|reinvite|reassign|make-admin|remove-admin`, `GET|DELETE /people/{email}/devices`, `GET|PUT /groups/{id}/access`, `GET /groups/{id}/delete-impact`, `DELETE /groups/{id}`, `POST /groups/{id}/restore`, `GET /approvals`, `POST /workflows/{gen}/releases/{v}/reject`, `PUT /access/settings`, `GET|PUT /access/storage`, `POST /access/storage/test`, `GET /usage/breakdown`.
- Builder: `GET /me/submissions` (each workflow row also carries `archived`: true when the admin archived it, so the app stops saying "waiting for release"), `POST /workflows/{gen}/releases/{v}/withdraw`, `GET /usage/compiles[/{id}]`, `GET /usage/me` (`{period, reset_at, builds_used, ai_credits_used}`: only the caller's own finished builds and AI tokens this period, any signed-in person), `GET /workflows/name-check` (`{available, checked}`), `GET /studio-sync/status|manifest|files/{sha}`, `POST /studio-sync/files[/target]`, `POST /studio-sync/bundles/{id}/commit` (body adds `signed_off`: a workflow draft is seen only by its author and the admin until it has been approved once; a rename into a taken name is `409 name_taken`), `GET /studio-sync/bundles/{id}/revisions` (`{rev, updated_at, history:[{rev, at, by}]}`, the Version list), `POST /events` (audit events from the computer, below). The manifest lists each bundle's `name_key`; a workflow without one is saved once more by the computer so name checks can see it. `POST /workflows/publish` takes `skill_sha` (fingerprint of the built workflow): `409 test_required` unless the newest `test_finished` event for that workflow passed on that exact build. `GET /updates/studio-manifest` adds `min_app`.

**Audit events (`POST /api/v1/events`, 2026-12-06).** Body `{events:[{event_id, kind, at, fields}]}` (max 100). The one list of kinds and fields is `packages/conxa-core/conxa_core/audit_events.py` (`KIND_AREA`, `FIELDS`; values must look like ids or codes, never text). Each new event becomes an audit line (`action = kind`, `resource_type = area`, `metadata = fields + area + at + event_id`); a repeated `event_id` is acknowledged and not kept twice; a `test_finished` carrying `workflow_id` and `skill_sha` also updates `workflow-tests/<workspace>`. The reply `{accepted:[event_id…]}` lists everything the computer may forget. The computer queues events in `shell/outbox.jsonl` (`services/event_outbox.py`) and sends at once, or at the next sync.
- Changed: publish takes `workflow_id`; compile reserve takes `group_id`; subscription create takes `interval`; run analytics and audit events are admin only.

## AI gateway and chat setting
- `PUT /api/v1/workspace/ai/{job}` accepts `auth: bearer|api_key_header|conxa_ticket` (a gateway keeps no key) and, for `running`, `chat_local: bool`, `chat_fallback: running_ai|none`.
- `POST /api/v1/workspace/ai/gateway-ticket {job}` (desktop app) → `{ticket, expires_in}`. `POST /api/v1/ai-gateway/verify {ticket}` (open) → `{active, workspace_id, email, job, role}`; `401 invalid_ticket`, `403 person_not_active`, `409 gateway_not_in_use`.

## Local shell files (never synced)

- `chats/index.json` rows: `{id, title, created_at, updated_at, pinned, archived, title_locked, mode: "run"|"plan"}`.
- `shell/workflow_marks.json`: `{pinned: [workflow_id], archived: [workflow_id]}`.
- `shell/notifications.json`: newest 200 of `{id, kind, text, route, created_at, read_at, source, dedupe_key}`.
- `shell/outbox.jsonl`: `{event_id, kind, at, fields}`; `fields` is allowlisted per kind (codes, counts, names).
- Cloud studio bundle row gains `name_key` (workflow bundles only); `POST .../commit` body gains `name`.

## Admin website endpoints (all under `/api/v1`, admin dashboard token only)

| Endpoint | Answer |
|---|---|
| `GET /dashboard/fleet?range=7d\|30d\|90d` | `{state, runs, worked, needed_person, failed, previous, series[], computers_online, computers_total, judged}` |
| `GET /dashboard/attention?range=&counts_only=1` | `{items[{id, kind, severity, workflow, group, person, since, ...}], counts{fixes_waiting, releases_waiting}}` |
| `GET /groups/summary`, `POST /groups`, `PATCH /groups/{id}` | group rows with `word`, `needs_you`, `workflows`, `people`; create/rename `{group_id, name}` |
| `GET /workflows/summary?group=`, `GET /workflows/{skill}/runs?result=&person=&cursor=` | workflow rows; run rows `{run_id, at, person, computer, result, stopped_at_step, failure_type}` (cursor = last `at` ms, 50 per page) |
| `GET /fixes?status=waiting\|history`, `GET /fixes/{id}`, `POST /fixes/{id}/deploy\|undo\|reject\|snooze` | fix card (see TRD §16.7) |
| `GET /computers`, `POST /computers/{id}/sign-out` | computer rows `{computer_id, name, person, app_version, last_seen, online, status}`, `used`, `limit` |
| `POST /onboarding` | company sign-up form (name, phone `+` digits, position); `GET /me` adds `profile_complete` |
| `GET /people?status=`, `POST /people`, `PATCH /people/{email}`, `POST /people/{email}/revoke`, `GET /groups/{id}/access`, `PUT /groups/{id}/access/{email}` | `PersonV2 {email, first_name, last_name, status, is_admin, run_groups, build_groups, last_seen, invited_at}`; body lists `run_groups`, `build_groups`, `confirm_text` (kept in the audit as `reason`); member role `run\|build\|none` |
| `GET /impact?range=` | `{hours_saved, value_amount, by_group[], by_workflow[], monthly[6], excluded[]}` |
| `GET /workflows/v2/skill-packs/versions` | each row adds `origin` (`recorded\|ai_fix`), `made_by`, `fix_id` |

- **Data.** Version row `ai_fix` block: `first_step, last_step, base_version, failure{code, step_index, run_id, at, trigger}, deployed_at/by, rolled_back_at/by, rejected_at/by, snoozed_until`; row `released_at`. KV: `person_email_index`, `onboarding_by_user`, `org_settings.profile`. Notice kinds added: `fix_deployed`, `fix_rolled_back`, `run_waiting`, `computer_limit`. Entitlement meter `computers` replaces seats. Known-group row: `status` loses `pending`, `pending_name` gone, new `dir_name`.
- **Error codes added.** `employee_email`, `not_invited`, `email_is_admin`, `email_exists`, `group_not_found`, `group_name_taken`, `group_name_required`, `groups_admin_only`, `cannot_change_admin`, `profile_incomplete`, `computer_limit`, `email_is_employee`, `person_not_joined`, `already_admin`, `not_admin`, `in_other_company`, `cannot_demote_self`, `last_admin`, `fix_not_found`, `fix_cannot_be_undone`, `ai_fix_failure_step_out_of_range`, `group_required`.
