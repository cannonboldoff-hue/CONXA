# 5. API Contracts

## 5.0 App-map contributions (`/api/v1/app-graphs`)

Clerk-authenticated, scoped to the caller's workspace (the server stamps `workspace_id` on every contribution, whatever the body says). Build Studio folds the maps; the cloud only stores them so teammates share them (`conxa-builder/python/services/app_graph_sync.py`, run on publish and by `sync_app_graphs`).

```
PUT    /api/v1/app-graphs/{app_key}/contributions/{contribution_id}   body: Contribution (§3.4l)   → {"ok": true}
DELETE /api/v1/app-graphs/{app_key}/contributions/{contribution_id}                                → {"ok": true}
GET    /api/v1/app-graphs/{app_key}/contributions                                                  → {"app_key", "contributions": [...]}
GET    /api/v1/app-graphs                                                                          → {"apps": [{"app_key", "contributions"}]}
GET    /api/v1/app-graphs/{app_key}/field                                                          → {"app_key", "popups": [{"title_tokens", "buttons", "class", "count", "known", "last_seen"}]}
```

`/field` counts the runtime's `app_obs` telemetry (docs section 4.x telemetry table) per popup shape over the caller's own visible runs; the same plan gate and retention as `GET /api/v1/tracking/drift`; the event fields are re-bounded server-side (<=8 title words, <=6 buttons, 40 chars each) because a token holder can send anything.

`app_key` must match `^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$` and `contribution_id` `^skill:[A-Za-z0-9._-]{1,128}$` (422 otherwise); the body's `app_key`/`id` must equal the path (422 `contribution_mismatch`); a contribution over 64 KB is 413 `contribution_too_large`; more than 500 per app is 409 `too_many_contributions` (replacing an existing one is always allowed).

## 5.1 Publish Skill Pack

**Publish never deploys — it uploads a "ready" version to Conxa Cloud.** A
Cloud admin's explicit Release/Deploy action (§5.1d) is the only thing that
activates a version and starts runtimes receiving it. See `docs/App-Flow.md`
§8.

**POST /api/v1/workflows/publish**

Request:
```json
{
  "slug": "acme",
  "skill_slug": "submit_expense",
  "group_id": "expenses",
  "group_name": "Expenses",
  "workflow_name": "Submit Expense",
  "display_name": "Acme Corp",
  "target_url": "https://app.acme.com",
  "protected_url": "https://app.acme.com/dashboard",
  "skill_pack_version": "0.2.0",
  "release_notes": "Fixed export bug",
  "tests_passed": true,
  "recording_duration_seconds": 312.5,
  "files": [
    {
      "path": "execution.json",
      "content_base64": "..."
    }
  ]
}
```
`group_name`/`workflow_name` are display-only, used by Cloud's Skill Packages
→ Group → Workflow navigation (§5.1d) — an older Build Studio that hasn't
picked them up yet just falls back to the slug/group_id. `tests_passed` is
Build Studio's own local test-gate result, surfaced to Cloud admins reviewing
a "ready" version alongside its diff and artifact. `recording_duration_seconds`
is how long the human took to perform the workflow once, live, during
recording (`Workflow.recording_duration_seconds`, computed at stop_recording
from the first/last event timestamp) — `null` for an older Build Studio or a
recording made before this field existed. On a successful publish it seeds
that workflow's ROI baseline (`tracking_analytics.seed_recorded_baseline`,
§5.7a) the first time only — a later republish, or an admin's own edit, is
never overwritten.

Response (200):
```json
{
  "slug": "acme",
  "version": "0.2.0",
  "files_written": 1,
  "sync_url": "/api/v1/skill-packs/acme/delta",
  "tracking": {
    "enabled": true,
    "tracking_url": "https://apis.conxa.in/api/tracking/acme/events",
    "tracking_token": "...",
    "company_id": "acme",
    "schema_version": 1
  },
  "workspace_id": "org_clerk123",
  "published_at": 1717000000.0
}
```
This response means the version is durably uploaded and **"ready"** — not
that it's live. `sync_url` and the tracking block go into the app's local
`pack.json`, but nothing about the runtime-facing
mutable mirror or the stable channel moves until Release/Deploy (§5.1d).

Duplicate-version publish → **409** `skill_pack_version_exists`, unless the
existing row is still `"ready"` (or legacy `"pending"`) — retrying an
unreleased version number is safe and expected, not an overwrite.

## 5.1a Versioned Endpoint Scheme (`{installer_version}`)

Publish, sync and telemetry addresses carry a generation, `{installer_version}` in the code (`publish_routes.SUPPORTED_INSTALLER_GENERATIONS`, `("v1", "v2")`), so the contract with computers can change without breaking the ones already set up. The name dates from the old per-company installers; there are none now.

**Dashboard endpoints** (Clerk-authenticated; workspace derived from authenticated principal, not a path parameter):
```
POST /api/v1/workflows/publish                                                  # legacy
POST /api/v1/workflows/{installer_version}/skill-packs/upload                   # versioned; same body/response as §5.1
GET  /api/v1/workflows/{installer_version}/skill-packs/versions                 # release history — see §5.1a below
GET  /api/v1/workflows/generations                                              # {current, supported, deprecated}
POST /api/v1/admin/workflows/generations                                        # admin flip (Bearer CONXA_ADMIN_TOKEN)
```

**Runtime endpoints** (bearer-token authenticated; workspace scoped by `{workspace_id}` path parameter):
```
GET  /api/v1/skill-packs/{workspace_id}/delta                                   # legacy
GET  /api/v1/workflows/{installer_version}/{workspace_id}/skill-packs/delta     # versioned; same as §5.9
POST /api/v1/workflows/{installer_version}/{workspace_id}/skill-packs/{slug}/artifacts   # recovery artifacts
POST /api/v1/tracking/{workspace_id}/events                                     # legacy ingest
POST /api/v1/workflows/{installer_version}/{workspace_id}/tracking/events       # versioned ingest; same as §5.6
```

**POST …/skill-packs/{slug}/artifacts** (added 2026-09) — one zip holding exactly the recovery artifacts this machine is missing, for one skill. Request `{"have": ["<sha256>", …]}` lists the hashes already in the machine's content-addressed store; the response body is `application/zip` containing every artifact whose hash is *not* in that list, with the archive's own checksum in the `X-Artifact-Sha256` response header. An unknown hash is ignored rather than rejected — the store is shared across every skill and workspace on the machine, so it legitimately holds hashes this skill never had. Nothing missing returns a valid empty zip, not an error.

Three deliberate differences from the delta route beside it:
- **Not rate limited.** The delta allows one request per token per 5 minutes; the artifact pass runs immediately after the code files land, so that window would refuse it every time. Authentication is identical — the exemption is pacing, never access.
- **Zip bytes returned directly**, not a link to one. Render's free plan has no persistent disk (the reason `_ensure_skill_pack_on_disk` exists), so an archive written somewhere to be fetched afterwards could be gone by the time the client asked.
- **No legacy unversioned equivalent.** A pack still carrying the old `sync_endpoint` shape gets no artifacts until it is republished onto the versioned form.

The delta response gained a matching per-skill `artifacts: [{path, sha256}]` array — metadata only, never `content_base64`. It is present on `no_change` entries too, so a pack installed before artifact sync existed can backfill without waiting for an unrelated republish. Everything not in the code set (`execution.json`, `recovery.json`, `inputs.json`, `manifest.json`, `validation.json`, `app_knowledge.json`) is an artifact; today that means `visuals/`. See `docs/TRD.md` §10.2 for the two-pass client behaviour and the on-disk store.

Every versioned route validates `{installer_version}` against the allow-list (400 `unsupported_installer_version` otherwise) and delegates to the exact same shared implementation function as its legacy, unversioned counterpart — behavior is identical across generations. The generation is written into `pack.json` and is never changed remotely for a computer that already has one. `POST /api/v1/admin/workflows/generations` changes only the default that new packs get. The unversioned routes stay mounted permanently (`docs/TRD.md` §3.3).

**GET /api/v1/workflows/{installer_version}/skill-packs/versions** — release history for the Skill Pack Publishing / Release Center page (version, release notes, publish timestamp, artifact hash, `is_latest`):
```json
{
  "slug": "acme",
  "skill_slug": "submit_expense",
  "current_stable": {"slug": "acme", "skill_slug": "submit_expense", "version": "0.3.0", "status": "published", "is_latest": true, "...": "same row shape as below"},
  "versions": [
    {"slug": "acme", "skill_slug": "submit_expense", "version": "0.4.0", "release_notes": "WIP export tweak",
     "group_id": "expenses", "tests_passed": true,
     "workspace_id": "org_clerk123", "owner_user_id": "user_123",
     "published_by": {"user_id": "user_123", "email": "a@acme.test", "name": "Ana"},
     "published_at": 1717000200.0, "files_written": 4, "file_count": 4, "size_bytes": 3010,
     "artifact_sha256": "7e5d...12", "status": "ready", "is_latest": false},
    {"slug": "acme", "skill_slug": "submit_expense", "version": "0.3.0", "release_notes": "Fixed export bug",
     "group_id": "expenses", "tests_passed": true,
     "workspace_id": "org_clerk123", "owner_user_id": "user_123",
     "published_by": {"user_id": "user_123", "email": "a@acme.test", "name": "Ana"},
     "published_at": 1717000100.0, "files_written": 6, "file_count": 6, "size_bytes": 4821,
     "artifact_sha256": "3f2a...c9", "status": "published", "is_latest": true},
    {"slug": "acme", "skill_slug": "submit_expense", "version": "0.2.0", "release_notes": "Initial release",
     "workspace_id": "org_clerk123", "owner_user_id": "user_123", "published_at": 1717000000.0,
     "files_written": 5, "artifact_sha256": "9c1b...44", "status": "published", "is_latest": false}
  ]
}
```
**KV namespace:** `skillpack_versions__{slug}__{skill_slug}` — one row per (skill, version). Duplicate-version publish → 409 `skill_pack_version_exists`; a byte-identical republish (same `artifact_sha256` as the current stable release) → 409 `skill_pack_artifact_unchanged` (see §5.1). `is_latest` tracks the stable channel, not "most recently published" — it moves on rollback too. `status` is one of: `"ready"` — uploaded and durably persisted, awaiting a Cloud admin's Release/Deploy decision (§5.1d); `"published"` — activated, the normal state for every row a Release or Rollback has ever pointed at; `"pending"` — legacy, a row left behind by a publish attempt that crashed before even reaching `"ready"` (safe to retry the same version number, but distinct from the new `"ready"` steady state). See §5.1d for the full release system this row shape backs.

## 5.1d Skill Pack Release System (per-skill: immutable versions, stable channel, rollback, diff)

Built on top of §5.1's publish endpoint — see `docs/archive/design/Implementation-Plan.md` §3.4 for the full design writeup. Every route below is Clerk-authenticated with `require_admin` gating; workspace is derived from the authenticated principal, not a path parameter.

**Re-scoped 2026-08-19 to per skill.** 1 Workflow = 1 Skill = 1 Skill Package = 1 independent version history = 1 independent release. Every route, KV namespace, and JSON shape below is keyed by **skill slug** — publishing, testing, versioning, and rolling back one skill (e.g. "create-a-lead") never requires, checks, or touches another skill (e.g. "update-opportunity") in the same workspace. `skill_slug` travels as a required body field on `POST`s with a body (`.../releases/preview`) and as a required `?skill_slug=` query parameter on every other route below (kept off the URL path itself to avoid re-numbering the existing route segments).

```
POST /api/v1/workflows/{installer_version}/releases/preview                              # dry run for ONE skill — proposed version, diff vs. that skill's own previous version, duplicate/unchanged flags
GET  /api/v1/workflows/{installer_version}/releases/{version}?skill_slug=...              # release detail + per-file sha256, for that one skill's own version row
GET  /api/v1/workflows/{installer_version}/releases/{version}/diff?skill_slug=...          # deterministic diff vs. the preceding published version OF THIS SAME SKILL
POST /api/v1/workflows/{installer_version}/releases/{version}/release?skill_slug=...       # Cloud-only: activate a "ready" version — the only action that deploys it
POST /api/v1/workflows/{installer_version}/releases/{version}/rollback?skill_slug=...      # move ONE skill's stable channel pointer back to an already-published version
GET  /api/v1/workflows/{installer_version}/deployments?skill_slug=...                      # runtime deployment status for ONE skill
GET  /api/v1/workflows/{installer_version}/releases/events?skill_slug=...                  # release-lifecycle audit trail for ONE skill
GET  /api/v1/workflows/{installer_version}/groups                                          # Cloud's Skill Packages → Group → Workflow navigation — Studio-synced groups (possibly empty) unioned with every skill ever published
PUT  /api/v1/workflows/{installer_version}/groups/{group_id}                               # admin only: upsert {group_id, group_name} (the website uses POST/PATCH /groups, §11)
```

**Publish vs. Release/Deploy.** `POST .../skill-packs/upload` (§5.1) only ever
writes the immutable snapshot and a version-history row with
`status: "ready"` — it never touches the mutable mirror `_build_delta`
serves, the `component_versions` entry, or the stable channel. `POST
.../releases/{version}/release` is the only thing that does all three
(mirrors `.../rollback`'s structure, just with the opposite precondition: a
`"ready"` row instead of an already-`"published"` one). This is what makes
"publish ≠ deploy" true at the data-plane level, not just a UI label — see
`docs/App-Flow.md` §8.1/§8.1a.

**Domain model:**
- **Immutable snapshot** — every publish writes its file set once, write-only, to `skillpack_release_files__{slug}__{skill_slug}__{version}` (KV) + `data_dir/skill-packs/{slug}/skills/{skill_slug}/releases/{version}/` (disk cache). Never touched again. This is what rollback restores from — no artifact is ever rebuilt, copied, or mutated. Contains only that skill's own files (`execution.json`, `recovery.json`, `inputs.json`, `manifest.json`) — never `pack.json`, which is company-level static config (target_url, tracking) a single skill's release/rollback must never mutate.
- **Mutable mirror** — the pre-existing `skillpack_files__{slug}` / `data_dir/skill-packs/{slug}/{group_id}/{skill_slug}/...` layout `_build_delta` (§5.9) has always served. Still one namespace per company (not re-keyed), but every publish/rollback call now only ever writes the one skill's own file subset into it — a sibling skill's files in the same mirror are never touched.
- **Stable channel** — `skillpack_channels` KV (still one namespace), row key is now the composite `"{slug}:{skill_slug}"`: `{"slug": "acme", "skill_slug": "create-a-lead", "stable": {"version": "1.3.0", "set_at": 1717000100.0, "set_by": "user_123", "reason": "publish"|"rollback", "from_version": "1.2.0"}}`. One channel per skill in V1. **Not** the same "channel" concept as §5.8's runtime/app self-update `dev`/`stable` channel — a separate, unrelated pointer this system doesn't read or write.
- **Release events** — `skillpack_release_events__{slug}__{skill_slug}` KV, an unbounded append-only array (`db_append`), one row per lifecycle action: `skill_version_created`, `skill_publish_started`, `skill_publish_succeeded`, `skill_publish_failed`, `release_started`, `release_succeeded`, `release_failed`, `stable_channel_changed`, `rollback_started`, `rollback_completed`. Every event is also mirrored into the existing `saas.add_audit_event` (§7's `saas` namespace) so the dashboard's Audit page needed no changes — but that log is a global 500-entry ring buffer across all workspaces, so the durable per-(slug, skill_slug) record here is the one to query for a specific skill's history. `stable_channel_changed` now fires from two different callers with a different `reason` (`"release"` vs. `"rollback"`) rather than from `publish` — publishing alone never emits it.
- **No data migration for the re-key.** These four namespaces are purely internal cloud bookkeeping — no installed runtime reads them directly (runtimes only ever see `component_versions`, `pack.json`, and the delta endpoint, all unchanged in shape — see §5.9). A pre-existing company-wide release published before this re-scoping simply won't appear in the new per-skill Release Center; that's an accepted gap, not a regression for any already-deployed runtime.
- **Known-skills registry** — `skillpack_known_skills` KV (row key `"{slug}:{skill_slug}"`, same pattern as `skillpack_channels`): `{slug, skill_slug, group_id, group_name, workflow_name, first_published_at, archived?, archived_at?}`, upserted at **publish** time (not release time). Deliberately independent of `pack.json`'s `skills`/`skill_groups` union, which only updates at Release/Deploy — this registry is what lets Cloud's Skill Packages → Group → Workflow navigation (`GET .../groups`) show a skill the moment it's published, before anyone has released it, without exposing anything runtime-facing early. `archived`/`archived_at` are set by **POST .../skills/archive** below and never touched by publish, so a republish of an archived skill's Build Studio project doesn't silently un-archive it.
- **Archive / Unarchive** — `POST .../skills/archive?skill_slug=` and `POST .../skills/unarchive?skill_slug=` (`release_routes.post_skill_archive`/`post_skill_unarchive`, `require_admin`). Archive removes the skill's slug from `pack.json`'s `skills`/`skill_groups` union (the same union `_build_delta`, §5.9, and Release/Deploy read and write) — installed runtimes drop it from `list_skills` at their next sync, but nothing already synced to a runtime's disk is deleted, and no version row, snapshot, or the stable channel is touched. Unarchive clears the flag and, if the skill has a stable release, folds it back into the `pack.json` union so runtimes pick it back up — the same union-membership step Release/Deploy uses. Both flip `archived` on the known-skills row above and record a `skill_archived`/`skill_unarchived` release-lifecycle event (§5.1d). While a skill is archived, **release** and **rollback** (both above) reject with 409 `skill_archived` — releasing a new version onto an archived skill would silently re-deploy it. `GET .../groups` includes `archived: bool` per workflow so the dashboard can show/hide the Restore action.
- **Known-groups registry** — `skillpack_known_groups` KV (row key `"{slug}:{group_id}"`): `{slug, group_id, group_name, created_at}`, upserted when Build Studio creates or renames a group (`PUT .../groups/{group_id}`), not at publish time. `GET .../groups` unions this registry with known-skills so an empty Studio group appears as a folder with `workflows: []`. A later publish of a skill with the same `group_id` attaches that workflow to the existing folder. Deleting a group in Studio does not remove the Cloud row. If the company slug has no SkillPack yet, the PUT creates a shell record from the caller's workspace name so the Skill Packages list has a company card to hang the folder on.

**PUT .../groups/{group_id}** request/response — Build Studio, `require_admin` + slug ownership (unclaimed slugs are claimed when the shell SkillPack is created):
```json
// request
{"group_name": "Sales", "company_name": "Acme"}
// response
{"slug": "acme", "group_id": "11111111-1111-1111-1111-111111111111", "group_name": "Sales"}
```

**POST .../releases/preview** request/response — one skill per call:
```json
// request
{"version": "0.4.0", "skill_slug": "submit_expense", "group_id": "expenses", "files": [{"path": "execution.json", "content_base64": "..."}]}
// response
{
  "slug": "acme", "skill_slug": "submit_expense", "previous_version": "0.3.0", "proposed_version": "0.4.0",
  "version_valid": true, "version_available": true,
  "artifact_sha256": "a1b2...", "artifact_unchanged": false,
  "diff": {
    "skills_added": [], "skills_removed": [],
    "steps_added": 2, "steps_removed": 1, "steps_modified": 3,
    "recovery_changed_skills": ["submit_expense"], "metadata_changed_skills": [],
    "summary": "+2 steps added, ~3 modified, -1 removed, ~1 recovery rule changed",
    "per_skill": {"submit_expense": {"status": "changed", "steps_added": 2, "steps_removed": 1, "steps_modified": 3, "recovery_changed": true, "metadata_changed": false}}
  }
}
```
For a brand-new skill (no previous publish), `previous_version` is `null` and the artifact-unchanged check is skipped entirely — no previous-version requirement, matching "publish a new skill's first version as v1.0.0." The diff is pure stdlib (`difflib` over a semantic per-step key — type/tab/frame/selector — excluding volatile targeting metadata like `identity_bundle`/`compiled_selectors`/`confidence`) — deterministic, no LLM, same function for the pre-publish preview and the published `.../diff` endpoint.

**POST .../releases/{version}/release?skill_slug=...** — Cloud-only, `require_admin` + slug ownership. 404 if the version doesn't exist for this skill; 400 `release_not_ready` if it isn't currently `"ready"` (already published, or still `"pending"`); 409 `release_snapshot_unavailable` if the snapshot is missing. Success response: `{"slug": "acme", "skill_slug": "create-a-lead", "released": "1.3.0", "previous_stable": "1.2.0"}`. Performs, in order: refresh the mutable mirror from the immutable snapshot; fold the skill into `pack.json`'s `skills`/`skill_groups` union (a no-op after the first release of a given skill); rewrite `component_versions`; move the stable channel; flip the row to `"published"` + `is_latest`. Every step is scoped to this one skill.

**POST .../releases/{version}/rollback?skill_slug=...** — `require_admin` + slug ownership. 404 if the version doesn't exist for this skill; 400 `release_not_published` if it isn't currently `"published"` (still `"ready"`, or a legacy `"pending"` row); 400 `already_stable` if it's already this skill's channel target; 409 `release_snapshot_unavailable` if it predates this feature. Success response: `{"slug": "acme", "skill_slug": "create-a-lead", "rolled_back_to": "1.2.0", "previous_stable": "1.3.0"}`. Every step (channel move, mirror restore, `component_versions` rewrite, `is_latest` flip) is scoped to this one skill — a sibling skill's stable version, live files, and version history are never touched by this call. **Rollback is always scoped to one workflow/skill — there is no group-level or bulk rollback anywhere in this system.**

**GET .../deployments?skill_slug=...** — reads `runtime_registrations` (§5.6/telemetry), filtered to the slug + caller's workspace, compared against THIS skill's channel stable version only:
```json
{
  "slug": "acme", "skill_slug": "submit_expense", "desired_version": "1.3.0",
  "machines": [{"machine_id": "install-abc", "platform": "win32", "runtime_version": "1.4.0",
                "installed_skill_versions": "1.3.0", "desired_skill_version": "1.3.0",
                "status": "up_to_date", "sync_error": null, "last_seen": 1717000200.0, "last_sync": 1717000200.0}],
  "summary": {"total": 1, "up_to_date": 1, "pending": 0, "failed": 0, "offline": 0, "unknown": 0}
}
```
`installed_skill_versions` is that one skill's installed version string (not the machine's full `{skill_slug: version}` map) — a machine current on every other skill but stale on this one reads `pending`, never `up_to_date`. `status` is one of, checked in this order: `offline` (stale `last_seen`, §5.6's 30-day window) → `failed` (the runtime's last phone-home reported a `sync_errors` entry for this skill AND the installed version still hasn't caught up to desired — an error that's since self-resolved never counts) → `unknown` (registration predates the runtime reporting `skill_versions`, or hasn't reported this skill yet) → `up_to_date` / `pending`. `sync_error` (`{code, at}` or `null`) is only populated when `status == "failed"`.

**Runtime telemetry extension** — `POST /api/v1/telemetry/runtime-start`'s `TelemetryBody` has two optional fields:
- `skill_versions: {company: {skill_slug: version}}`, populated by `runtime/installed_versions.js` off the same `current` junction / `version.json` §5.9/§8 already describe. Omitted entirely by a runtime that hasn't self-updated to report it yet — its registrations just read as `unknown` above rather than a fabricated `up_to_date`. Sticky: an omission never overwrites a previously-reported value (an older runtime that stops sending it doesn't regress an already-known state to `unknown`).
- `sync_errors: {company: {skill_slug: {code, at}}}`, populated by `runtime/sync_errors.js` off `pack.json.last_sync_errors` — the per-skill failures `runtime/sync.js` records on a checksum mismatch, download failure, or activation failure, and clears the moment that skill next activates successfully. **Not sticky**: always overwritten in full on every phone-home, since an empty `{}` is itself a real signal ("nothing failed this round"), unlike `skill_versions`.

**Machine Registry fields (added 2026-08-22)** — `hostname`, `username`, `os_release`, `os_arch` (strings, from Node's `os` module) and `capabilities` (`{max_recovery_tier, update_channel}`, feature flags only — not a tool list). All five are optional and sticky like `skill_versions`. `username` is the local OS account running the agent — there is no Clerk/end-user identity on an installed runtime, so this is the only available "who" signal. See §5.9a for the fleet-visibility read/revoke API these back.

**KV namespaces (re-keyed 2026-08-19 to include `skill_slug`):** `skillpack_release_files__{slug}__{skill_slug}__{version}`, `skillpack_channels` (composite row key `"{slug}:{skill_slug}"`), `skillpack_release_events__{slug}__{skill_slug}`, `skillpack_known_skills` (composite row key `"{slug}:{skill_slug}"`, publish-time index, see above) — see §7.

## 5.2 Skill Pack Delta

See §5.9 (Skill-Pack Delta Sync) — the sole current contract for this endpoint. An earlier revision of this document described a single shared pack-wide version here; that has been superseded by §5.9's per-skill version map and removed to avoid two contradictory contracts for the same endpoint.

## 5.3 Entitlements

Plans, meters and capabilities are explained in `docs/TRD.md` §13.5; prices in `docs/cost_model.md`.

**GET /api/v1/entitlements/current**

```json
{
  "workspace_id": "org_123",
  "plan": "starter",
  "period": "billing:1782691200",
  "reset_at": "2026-06-29T00:00:00Z",
  "trial_ends_at": null,
  "trial_expired": false,
  "wallet": {"compile_credits": 0, "human_edit_tokens": 0, "ai_usage_credits": 0},
  "meters": {
    "computers": {"used": 4, "limit": 15, "remaining": 11, "unlimited": false},
    "compile_credits": {"used": 12, "limit": 50, "remaining": 38, "unlimited": false},
    "human_edit_tokens": {"used": 230000, "limit": 5000000, "remaining": 4770000, "unlimited": false},
    "ai_usage_credits": {"used": 230000, "limit": 5000000, "remaining": 4770000, "unlimited": false},
    "running_ai_tokens": {"used": 12000, "limit": null, "remaining": null, "unlimited": true}
  },
  "capabilities": {
    "ops_tier": "full",
    "compile_pool": "standard",
    "vision_fallback_on_exhaustion": false,
    "blur_all_typed_values": false,
    "data_privacy": false
  },
  "workflow_lock": {
    "limit": 50, "active": 12, "locked": 0,
    "workflows": [{"workspace_id": "org_123", "workflow_id": "wf1", "created_at": "2026-06-01T00:00:00Z", "locked": false}]
  }
}
```

- **Period.** Subscribed workspaces: `billing:<current_period_end_unix>`, and `reset_at` is the next payment. Others: the UTC calendar month (`YYYY-MM`). `trial_ends_at` / `trial_expired` are set only for the trial (`free`).
- **`human_edit_tokens` and `ai_usage_credits` are the same number.** The first is the old wire name, kept for installed apps. `usage_class="ai_credits"` is canonical; `human_edit` is a permanent alias. New counters are written as `ai_credits_*`; reads still add the old `human_edit_*` ones.
- **`running_ai_tokens`** only shows the Running AI's part of the same pool; it has no limit of its own.
- **`wallet`** is what is left of old one-time packs. It never expires and is spent after the monthly allowance. Nothing adds to it now.
- **`vision_fallback_on_exhaustion`** and **`blur_all_typed_values`** are off on every plan and set per company through `entitlement_overrides`. The app reads the first once per compile (`backend.py::_apply_vision_fallback_entitlement`).

**`workflow_lock`: the persistent list of published workflows.** `compile_credits` above is a *monthly* meter that resets every period; it never reclaims access to workflows a workspace already published in an earlier, higher-tier period. `workflow_lock` is the separate, never-resetting answer to that gap: every distinct `(workspace_id, workflow_id)` a workspace has ever published is recorded once, on first publish, in the `entitlement_workflows` KV namespace (`app/services/entitlements.py::record_published_workflow`). On every read, `_reconcile_workflow_locks` reuses the plan's current `compile_credits` number as a standing cap on how many of those workflows may stay **active** — it keeps the `limit` most-recently-published unlocked and locks the rest, oldest first. This self-heals on every read: a downgrade locks the oldest excess automatically, an upgrade unlocks them back in the same order, with no separate migration step. `ensure_workflow_publishable` enforces the same cap at publish time (`app/api/publish_routes.py`): republishing an already-active workflow (a new version) is always allowed; republishing a **locked** one raises `workflow_locked` (402); publishing a **brand-new** workflow once the workspace is already at its cap raises `workflow_limit_exceeded` (402). Scope is deliberately company-side only — locking never touches already-installed end-customer runtimes, which keep syncing and running a workflow they already have regardless of the SaaS company's current plan (execution is local and the cloud isn't in that path, same rationale as `ensure_trial_active`). Gated by the same `entitlements_enforce_compile` flag as the monthly meter.

**POST /api/v1/usage/compile/reserve**

Request:
```json
{
  "reservation_id": "cmp_org_123_wf_123_sess_123",
  "workflow_id": "wf_123",
  "session_id": "sess_123"
}
```
Refused with `402 trial_expired` before anything is reserved when the trial is over.

Response:
```json
{
  "reservation_id": "cmp_org_123_wf_123_sess_123",
  "status": "reserved",
  "remaining_compile_credits": 157
}
```

**POST /api/v1/usage/compile/commit**

Request:
```json
{"reservation_id": "cmp_org_123_wf_123_sess_123"}
```

**POST /api/v1/usage/compile/release**

Request:
```json
{"reservation_id": "cmp_org_123_wf_123_sess_123"}
```
`reserved` → `released` only — a no-credit-ever-spent cancel. Does nothing to a `committed`
reservation (returns its current status unchanged); use refund for that case.

**POST /api/v1/usage/compile/refund** (added 2026-08-23, part of the mega-workflow 502 fix —
see `TRD.md` §13.3)

Request:
```json
{"reservation_id": "cmp_org_123_wf_123_sess_123"}
```
Response:
```json
{"reservation_id": "cmp_org_123_wf_123_sess_123", "status": "refunded"}
```
`committed` → `refunded`: gives back a credit already committed and spent when the compile then
aborted on an infrastructure failure (cloud LLM proxy unavailable, or a vision anchor call that
failed on `vision_llm_request_failed` specifically) rather than anything the user did — the
credit is committed *before* any LLM call (`handlers/compile.py`), so an infra failure otherwise
burns it for nothing. Idempotent (a second refund of the same reservation is a no-op, returns
`refunded`); `409 compile_reservation_not_committed` if called on a reservation that was never
committed (use release for that). Deliberately narrow: Build Studio calls this only for
`CloudUnreachable`/`ProxyUnavailable` and that one `VisionAnchorGenerationError` reason — never
for a content/quality failure (a bad answer, an invalid primary phrase), or repeated bad input
becomes free.

Stable entitlement error details (returned as HTTP `402` for quota-exhausted, `403`/`503` for
config/availability):
- `compile_credit_limit_exceeded` — 402, compile-credit reservation at limit (checked at `/usage/compile/reserve`)
- `human_edit_pool_exceeded` — 402, monthly Human-Edit token pool exhausted (checked at the LLM proxy)
- `ai_credits_exceeded` — 402, the same pool, for callers that sent `ai_credits` or `running_ai`
- `computer_limit` — 409, only at `POST /computer-sign-in` (§11)
- `trial_expired` — 402, the 14-day trial is over; blocks the LLM proxy, compile reserve and publish
- `plan_required` — 403, a company AI needs Business or Enterprise
- `ops_tier_required` — 403, dashboard/audit/drift route requested above the plan's `ops_tier`
- `entitlements_unavailable` — 503, cloud could not evaluate entitlements (quota-gated actions blocked)
- `invalid_usage_class` — 400

**Enforcement is on by default** (`entitlements_enforce_compile`, `_human_edit`, `_computers`, `_access` in `config.py`). A plan whose limit is `null` (`development`) is never blocked.

**Whose company a write belongs to.** `deps.own_workspace_slug` accepts only the caller's own workspace id or slug (`403 workspace_forbidden`). There is no separately claimed slug (`docs/Security.md` SG-28).

**POST /api/v1/entitlements/admin/billing** (`Authorization: Bearer CONXA_ADMIN_TOKEN`) — body
`{workspace_id | email, plan, duration_days?, entitlement_overrides?}`. `entitlement_overrides` is an
optional object (e.g. `{"computers": 80}`) stored on the billing record as-is and validated per key when read
(`_limits_from_billing`); it replaces earlier overrides, `{}` clears them, omitting it leaves them alone.
The response `limits` is the effective result.

## 5.4 Billing

The live payment gateway is **Cashfree** (switched from Razorpay 2026-06-30 — see `cashfree_routes.py`, mounted at `/api/v1/subscriptions`).

**POST /api/v1/subscriptions/create**

Request:
```json
{"tier": "starter", "interval": "monthly", "customer_email": "...", "customer_phone": "..."}
```

`tier` is `starter`, `company` or `pro`; `interval` is `monthly` or `annual`. Enterprise is sold by a person, not by checkout. Calls Cashfree's
`POST /pg/subscriptions` (header `x-api-version: 2025-01-01`) server-side and returns:
```json
{
  "subscription_id": "conxa_<workspace>_<tier>_<epoch>",
  "session_id": "<Cashfree subscription_session_id>",
  "checkout_mode": "sandbox",
  "plan_id": "<Cashfree planId>",
  "amount": 5999,
  "currency": "INR",
  "tier": "starter"
}
```

The workspace↔subscription↔tier mapping is stored server-side in the `cashfree_sub_workspace` KV namespace (keyed by our `subscription_id`) for later webhook lookup, since Cashfree does not know the originating workspace. The frontend opens checkout with Cashfree's browser script (`subscriptionsCheckout`, `session_id`, `checkout_mode`).

**Add-ons** are separate subscriptions, allowed only on a paid plan.

- `GET /api/v1/subscriptions/addons` → bundles `addon_small` (₹2,999: +5 computers, +20 builds, +2M tokens), `addon_medium` (₹7,999: +15/+60/+6M), `addon_large` (₹19,999: +50/+150/+15M), and `privacy` (₹9,999/month, ₹99,990/year; Office and Company only).
- `POST /api/v1/subscriptions/addons/subscribe` `{addon, interval}` (admin) → `{subscription_id, session_id, checkout_mode, addon, interval}`. Errors: 409 `addon_needs_paid_plan`, `privacy_already_included`, `privacy_already_active`; 400 `unknown_addon`, and 400 for a yearly bundle.
- Billing record: `addons: {<subscription_id>: {addon, status}}`; `cashfree_sub_workspace[sub]` carries `addon`.
- Env: `CASHFREE_COMPANY_PLAN_ID`, `CASHFREE_COMPANY_ANNUAL_PLAN_ID`, `CASHFREE_ADDON_SMALL/MEDIUM/LARGE_PLAN_ID`, `CASHFREE_PRIVACY_PLAN_ID`, `CASHFREE_PRIVACY_ANNUAL_PLAN_ID`. Production start-up requires the Office, Company and Business ids; add-on ids are optional.
- Entitlements gain `capabilities.data_privacy`.

**POST /api/v1/subscriptions/cancel** (admin)

Stops renewal. Returns `{"cancelled": true, "ends_at": <epoch|null>}`. The paid plan stays until `current_period_end` (`billing.cancel_at_period_end`), then resolves to free without a job; the Cashfree CANCELLED notice does not downgrade early. `409 no_active_subscription`; `502 cashfree_cancel_failed` changes nothing.

`GET /api/v1/subscriptions/plans` also returns `annual_available`. `GET /api/v1/audit-events` (admin; newest first; filters `person`, `workflow`, `outcome=ok|failed`, `since`, `until` in epoch seconds, applied before `limit`) returns each event with `actor`. Runs appear as `run_ok` / `run_failed` with `metadata {run_id, version, computer, failed_step, reason, kind, outcome, duration_ms}`. A group access change records `group_access_change`. The trail is read a month at a time: without `month` the newest months that fill `limit` are returned; `month=YYYY-MM` returns exactly that month; both return `month` and `older_month` (the next older month with entries, looked up to 36 months back, else null). The app's `POST /api/v1/audit/ai-jobs` writes `ai_job` entries `{job: compile|edit|chat|list_match|ai_fix, source: conxa|company|gateway|local, model, calls, workflow_id}`. Organisation admins hold every permission in every group (roster entry only; desktop tokens are still never admin). `POST /api/v1/workflows/{gen}/ai-fixes` refuses with `422` and one of `ai_fix_not_steps`, `ai_fix_bad_range`, `ai_fix_changed_earlier_step`, `ai_fix_changed_later_step`, `ai_fix_changed_outside_steps`, `ai_fix_removes_steps`, `ai_fix_step_not_allowed`, `ai_fix_step_field_not_allowed`, `ai_fix_adds_irreversible_step`, `ai_fix_drops_irreversible_step`.

**POST /api/v1/subscriptions/verify**

Request:
```json
{"subscription_id": "<subscription_id from create>"}
```

Response:
```json
{"success": true}
```

The subscription must belong to the caller's workspace (the `cashfree_sub_workspace` mapping written at checkout): another workspace's, or an unknown, id returns 403 `subscription_forbidden` before Cashfree is called. Fetches `GET /pg/subscriptions/{subscription_id}` from Cashfree, resolves the tier from the returned `plan_details.plan_id`, and only when `subscription_status` is `ACTIVE` upserts the billing record (`plan`, `status: "active"`, `subscription_id`, `current_period_end`); `BANK_APPROVAL_PENDING` returns `{"success": false, "pending": true}`; any other status returns 400 `subscription_not_active`. Neither changes anything.

**POST /api/v1/subscriptions/webhooks/cashfree**

Cashfree webhook endpoint. Public at the sign-in gate (Cashfree sends no Clerk token) and fail-closed: no `cashfree_webhook_secret` configured returns 503 `webhook_not_configured`, a missing or wrong signature returns 400 `invalid_signature`. The signature is base64 HMAC-SHA256 of `x-webhook-timestamp` + raw body, sent in `x-webhook-signature` (`_cf_webhook_signature()`), keyed by the API secret key or `CASHFREE_WEBHOOK_SECRET`. Handled types: `SUBSCRIPTION_PAYMENT_SUCCESS` and `SUBSCRIPTION_STATUS_CHANGED`; the Cashfree dashboard must send webhook version 2025-01-01. Activation/charge events refresh `current_period_end`; cancellation clears it.

## 5.5 LLM Proxy Usage Class

`POST /api/v1/llm/proxy/text` and `/vision` accept:

```json
{
  "task": "anchor_vision",
  "payload": {},
  "timeout_ms": 120000,
  "usage_class": "ai_credits"
}
```

Allowed `usage_class` values are `compile`, `ai_credits` (canonical; also covers every Studio chat, Clarify, auto-fix and Human Edit call), `human_edit` (legacy alias of `ai_credits`) and `running_ai`. Missing `usage_class` defaults to `compile`.

**`POST /api/v1/llm/proxy/decide`** (Proof-of-Done picker) — same envelope and the same entitlement, quota and
concurrency gates, but the call goes to the decision model, not the text/vision pool (`app/llm/decisions.py`; an
company's own AI never applies to it). `payload` is `{input: "<value-free step facts>", questions: [{name,
instructions}]}`; every question is sent upstream as a `noul` (at most 40; names, instructions and input are
length-capped). Response: `{"probabilities": {"<name>": 0.0-1.0}}`, only for questions the model answered with a valid
probability. Status: `501 decide_unavailable` when `LLM_DECISIONS_API_KEY` is empty (not 503: Studio retries
502/503/504 with backoff, and an off feature must cost nothing); `502 llm_all_providers_failed` when the provider
call failed. The upstream request is OpenRouter's alpha Decisions API (`POST https://openrouter.ai/api/alpha/decisions`:
`model`, `state: [text]`, `questions: {name: {type: "noul", instructions, criteria}}`; answers come back as
`answers: {name: {noul: probability}}`); settings `llm_decisions_endpoint`, `llm_decisions_path`,
`llm_decisions_model`, `llm_decisions_api_key`.
A workspace on its own Building AI gets `409 company_ai_required` from every proxy route.

From the desktop app, `usage_class: "running_ai"` is accepted only with the Running AI's own tasks (`docs/TRD.md` §13.4), and those only with it.

**`POST /api/v1/llm/proxy/text/stream` and `/vision/stream`** (BUILD-26 stage c) — same request
body as above, for a task that wants its reply streamed (currently only `copilot_reply`). Response
is `text/event-stream`: zero or more `data: {"delta": "..."}` lines as text arrives, then either
`data: {"done": true, "text": "<full text>"}` or `data: {"error": "<message>"}` if every provider
failed before producing any text. Usage is metered once, after the stream ends, from the full
accumulated text — never per chunk. Entitlement/quota/workspace-concurrency checks happen before
the stream opens, same as the blocking endpoints; once streaming has started, a downstream
entitlement-recording failure can only be logged (the reply has already reached the client).

Response when up-to-date:
```json
{
  "current_version": "0.2.0",
  "base_version": "0.2.0",
  "files": []
}
```

## 5.6 Telemetry Ingest

**POST /api/tracking/{company}/events** (also served at `/api/v1/tracking/{company}/events` — both are permanent back-compat aliases, see CLAUDE.md Key Invariants) and its versioned equivalent **POST /api/v1/workflows/{installer_version}/{company}/tracking/events** (§5.1a).
**Header: X-Tracking-Token: {token}**

Request: See §4.1 above.

Response (202):
```json
{"ok": true}
```

## 5.7 Tracking Runs Query

**GET /api/v1/tracking/{company}/runs?limit=50&offset=0**
**Header: Authorization: Bearer {clerk_jwt}**

Response:
```json
{
  "runs": [
    {
      "run_id": "run_abc123",
      "workflow_id": "acme",
      "workflow_ver": "0.2.0",
      "runtime_ver": "1.0.0",
      "uid": "...",
      "wid": "...",
      "status": "ok",
      "duration_ms": 20000,
      "total_steps": 5,
      "recovered_steps": 1,
      "failed_step_id": null,
      "failure_code": null,
      "started_at": 1717000000,
      "server_ts": 1717000025.3
    }
  ],
  "total": 1,
  "workspace_id": "org_clerk123"
}
```

**GET /api/v1/tracking/{company}/runs/{run_id}** additionally returns `summary` (the same
run-summary shape as above) and `steps` — the per-step outcome used by the run drill-down:

```json
{
  "steps": [
    {"index": 0, "label": "Step 1", "status": "ok", "tiers": [], "assertionsPassed": 1, "assertionsFailed": 0},
    {"index": 2, "label": "Step 3", "status": "recovered", "tiers": ["Tier A"], "assertionsPassed": 0, "assertionsFailed": 0},
    {"index": 3, "label": "Step 4", "status": "failed", "tiers": [], "assertionsPassed": 0, "assertionsFailed": 1},
    {"index": 4, "label": "Step 5", "status": "not_reached", "tiers": [], "assertionsPassed": 0, "assertionsFailed": 0}
  ]
}
```

`status` is derived server-side (`tracking_analytics.run_step_flow`) rather than in the
frontend, so the run view and the dashboard aggregates classify a recovery the same way.
`tiers` uses the product labels `Tier A` (in-process) and `Tier B` (agent). Runtime event codes may still say `recovery_tier{N}` (1–2 = A, 3–4 = B).
`run.js` does not reliably emit a per-step success event, so a step is treated as healed
unless it is positively known to have failed; steps after the failing one are reported as
`not_reached` rather than omitted.

## 5.7a Operations Analytics

Aggregation for the operations dashboard lives in `app/services/tracking_analytics.py` as
pure functions over the record list `tracking._visible_run_records` produces. Everything is
derived from telemetry the runtime already emits — no new event codes, no LLM calls.

**GET /api/v1/tracking/dashboard?range={24h|7d|30d|90d}** — unknown values fall back to `7d`.

Returns the pre-existing keys (`metrics`, `recovery_type_usage`, `recovery_usage_by_step`,
`recovery_usage_by_workflow`, `most_failed_workflows`, `most_failed_steps`,
`execution_trend`, `assertion_health_by_step`) plus the keys below. Each
`assertion_health_by_step[]` row also carries `previous_pass_rate` (added 2026-09-29): the same
step's pass rate over the previous equal period, or `null` if it reported no checks then.

| Key | Shape |
|---|---|
| `granularity` | `"hour"` for `24h`, `"day"` otherwise |
| `series[]` | `{bucket, at, executions, successful, failed, recovered, success_rate, avg_duration}` — pre-seeded so quiet periods are zeros, not gaps. `success_rate` is `null` when nothing completed, which is distinct from a genuine 0% |
| `kpis[]` | `{key, label, unit, direction, value, previous, delta, delta_pct, series[]}`. `direction` (`up_good`/`down_good`) tells the UI which way is an improvement per metric |
| `health` | `{score, grade, factors[], summary}`. `score` is `null` (grade `"No telemetry"`) for a workspace with no runs — never 0. Factor weights sum to 100: success rate 40, assertion pass rate 20, drift resistance 15, zero-token healing 15, runtime freshness 10 |
| `workflows[]` | Per-skill rollups grouped by `(company, workflow_id)` — runs, success rate, `success_rate_delta` vs the previous equal period, recovery/unattended rate, p50/p95 duration, and a nested `versions[]` breakdown (`{version, runs, success_rate, recovery_rate, last_seen, first_seen}`, newest `last_seen` first). `first_seen` (added 2026-09-29) is the version's first run **inside the window**, not its publish time |
| `recovery_cascade` | Sankey `{nodes, links}` over `Entered recovery → Tier A → Tier B → Healed \| Failed`, plus `entered_recovery`, `healed`, `failed`, `heal_rate`, `resolved_directly`, `tier_touch[]`, `zero_token_heals`, `agent_assisted` |
| `reliability_heatmap` | `{cells[{weekday, hour, runs, successful, failed, success_rate}], max_runs}`, UTC |
| `failure_codes[]` | `{code, count, last_seen, workflow_count}` |
| `roi` | `{assumptions, estimated{...}, measured{...}}` — see below |
| `insights[]` | `{id, severity, title, body, metric, evidence}`, most severe first, capped at 8 |
| `stale_runtimes` | Registrations with no report in 30+ days |
| `reconciliation` | PROD-18 — see §5.7c below. Computed from the same `current` records this table's own scan already produced; no extra query |

Only steps that entered recovery appear in `recovery_cascade`; the far larger directly-resolved
population is reported as `resolved_directly` instead, because folding it in would compress
every other band to a hairline. `zero_token_heals` counts **steps that healed without ever
reaching a paid tier** — not Tier A event hits, which would double-count a step that tried
both and would credit a step that only succeeded after escalating to a model.

`roi.estimated` (hours saved, value) depends on the stored assumptions; `roi.measured`
(unattended completions, self-healed runs, zero-token heals, agent-assisted heals) does not.
They are separate objects so the UI can never present an assumption as a measurement.

`roi.assumptions.per_workflow` (keyed `"{workspace_id}/{workflow_id}"`) is auto-seeded from
`Workflow.recording_duration_seconds` the first time a skill publishes successfully
(`publish_routes._publish_skill_pack_impl` → `tracking_analytics.seed_recorded_baseline`) —
seed-once: an existing key, whether from an earlier auto-seed or an admin's own edit, is never
overwritten by a later publish. Each `roi.estimated.by_workflow[]` row also nets
`HUMAN_OVERSIGHT_SECONDS` (a fixed 20s/run — the human still has to start each run) out of
`minutes_saved`/`hours_saved`, and carries a measured `automated_minutes` (summed
`summary.duration_ms` for that workflow) alongside the assumption-derived baseline, so the UI
can show recorded baseline vs. measured automated time vs. net hours saved on one row.

**GET /api/v1/tracking/activity?limit=50&before={epoch_ms}** — recent runs across every
visible company, newest first, each with `recovery_tiers[]`. Separate from the dashboard
payload because a live feed polls often and must not re-run the full aggregation. The Cloud
dashboard stopped calling it on 2026-09-29 (the Overview no longer shows a live feed); the
endpoint is kept for API clients.

**GET /api/v1/tracking/workflows/{company}/{slug}?range=** — step-level drill-down for one
skill: `summary`, `series[]`, `steps[]`, `recovery_cascade`, `failure_codes[]`,
`assertion_health[]` (with `previous_pass_rate`, as above), `recent_runs[]`.

**GET | PUT /api/v1/tracking/roi-assumptions** — read/write the `roi_assumptions` row for the
caller's workspace. `PUT` requires admin or owner (`app.services.rbac.require_admin`) and
normalizes input rather than trusting it.

> **One scan per request.** `_visible_run_records` reads every run's full event list out of
> KV, so it is the dominant cost of the dashboard. `tracking_analytics.dashboard` performs
> that scan once and derives every block from it, passing the records into
> `tracking._dashboard_metrics` via its optional `records` parameter. Adding a further
> endpoint that re-scans for one more panel would repeat the most expensive thing the
> dashboard does — extend the composed response instead.

## 5.7b Governance Policy (PROD-18)

**PUT /api/v1/tracking/{workspace_id}/policy**
**Header: Authorization: Bearer {clerk_jwt}** — admin only (`require_admin`), gated `ops_tier=full`. `{workspace_id}` must be the caller's own workspace id or slug (else 403 `workspace_forbidden`); the policy is always stored under the slug, which is what the runtime reads.

Request body: `{windows: [...], denied_hosts: [...], enforce, require_receipt, ttl_s}` — see
§4.2a for the field shapes. Validates every window's `tz` against the IANA database
(`zoneinfo`), `days` (ints 1–7), and `start`/`end` (`HH:MM` 24h) — a validation failure
returns **422** with the offending field named, not a 500. Increments `policy_version`,
stamps `issued_at`/`expires_at` (`ttl_s`, default 7 days), signs, and stores. Returns the
signed document (§4.2a shape).

**GET /api/v1/tracking/{workspace_id}/policy**
**Header: X-Tracking-Token: {token}** — the same per-workspace tracking token ingest uses,
not a Clerk session (the route is public at the sign-in gate; the handler checks the token). This is deliberate: a workspace with telemetry disabled has no token
and therefore cannot fetch policy either — you cannot govern what you cannot audit (see
`docs/Audit-and-Control.md` §5). Returns the stored signed document, or **404** if the
workspace has never had a policy written (a signal the runtime treats as "genuinely
ungoverned," distinct from a fetch failure — see `runtime/app/policy_gate.js::loadPolicy`).
No signing happens on this read path; signing happened once at `PUT` time, matching
`GET /api/v1/manifest.json`'s pattern (§5.8).

## 5.7c Reconciliation (PROD-18)

**GET /api/v1/tracking/{workspace_id}/reconcile?range={24h|7d|30d|90d}**
**Header: Authorization: Bearer {clerk_jwt}** — gated `ops_tier=full`, the same tier `/drift`
requires; this is an audit surface, not a basic metric.

```json
{
  "range": "30d",
  "runs_started": 1412,
  "runs_completed": 1388,
  "runs_abandoned": 19,
  "runs_in_flight": 5,
  "abandoned_runs": [{"run_id": "...", "workflow_id": "...", "company": "...", "last_seen": 1717000000}],
  "chain": {
    "verified": 1201, "gap": 2, "broken": 0, "none": 209,
    "gap_runs": [{"run_id": "...", "missing_seqs": [2]}],
    "broken_runs": [{"run_id": "..."}]
  }
}
```

`runs_abandoned` = a run whose most recent activity (`app.services.tracking._record_time_ms`)
is more than 10 minutes old and which never emitted a terminal `wf_ok`/`wf_fail` — the
"evidence never arrived" case `_completed()` silently excludes from every success-rate
number elsewhere in the dashboard (see `docs/Audit-and-Control.md` §1). `runs_in_flight` is
the same "no terminal event yet" state within the 10-minute grace, i.e. genuinely still
running. Backed by `app.services.tracking_analytics.reconciliation()`, called both here
(its own `_visible_run_records` scan, since this is human-invoked at audit cadence, not
polled) and inside `dashboard()` (§5.7a, reusing that endpoint's existing scan for free).

## 5.8 Unified Signed Runtime Manifest

**GET /api/v1/manifest.json** — the single source of truth for `runtime/manifest_manager.js`'s self-updater. Replaces the three previous manifest endpoints (still served as deprecated shims — see below). Served straight from `manifest` KV; signed once at publish time, not on the read path.

**Update channels.** An optional `?channel=dev|stable` query param selects the update channel (default `stable`). Dev builds (prerelease tags) publish to `dev`; the promotion workflow re-publishes the exact signed artifact to `stable`. Channel data is namespaced in KV — `stable` keeps the original unsuffixed `component_versions` / `manifest` namespaces (byte-identical to before), `dev` uses `:dev`-suffixed namespaces — so a dev runtime (`CONXA_UPDATE_CHANNEL=dev`) never sees a stable build and vice-versa. The same server-side Ed25519 key signs every channel; the runtime's baked-in public key verifies all of them. The response carries a `"channel"` field. `POST /admin/component-versions/{component}?channel=<channel>` targets the same dimension.

Response (`packages/conxa-core/conxa_core/models/manifest.py:UnifiedManifest`):
```json
{
  "manifest_version": 3,
  "generated_at": "2026-07-01T00:00:00Z",
  "mcp_protocol_version": "2024-11-05",
  "minimum_versions": {"conxa_runtime": "host-v1.0.0", "conxa_app": "app-v1.0.0"},
  "compatibility": {},
  "conxa_runtime": {
    "version": "host-v1.1.0",
    "released_at": "2026-07-01T00:00:00Z",
    "required": false,
    "files": [
      {"filename": "conxa-runtime.exe", "url": "https://github.com/.../conxa-runtime.exe", "sha256": "abc123..."},
      {"filename": "keytar.node", "url": "https://github.com/.../keytar.node", "sha256": "def456..."}
    ],
    "rollout": {"percentage": 100, "halted": false}
  },
  "conxa_app": {
    "version": "app-v1.5.0",
    "min_host": "host-v1.0.0",
    "files": [{"filename": "conxa-app-app-v1.5.0.zip", "url": "https://github.com/.../conxa-app-app-v1.5.0.zip", "sha256": "abc123..."}],
    "rollout": {"percentage": 100, "halted": false}
  },
  "skill_packs": {
    "acme": {
      "invoice-automation": {"version": "v1.2.0", "min_runtime": "app-v1.0.0", "files": []}
    }
  },
  "signature": "base64-encoded-ed25519-signature"
}
```

**Digest env vars are shape-validated at import time (added 2026-09-18).** Every `sha256`/`sha512`
field above the legacy `deps-manifest`/`conxa-runtime-manifest`/`conxa-app-manifest` shims serve
(`app/api/updates_routes.py`'s `CONXA_HOST_WIN_SHA256`,
`CONXA_KEYTAR_WIN_SHA256`, `CONXA_APP_BUNDLE_SHA256`, `CONXA_STUDIO_WIN_SHA256/SHA512`,
`CONXA_EXECUTE_WIN_SHA256/SHA512`) is read straight from the environment as a module-level
constant. A live incident showed why that needs a check: one of these was set to a
release-notes-style `"<filename>  <hash>"` two-column line instead of the bare hex digest — every
client's own checksum verification then rejected the download forever, silently, with nothing
pointing back at the env var. `_validate_digest_env_vars()` now runs once at module import and
raises `RuntimeError` (refusing to boot) if any non-empty digest env var isn't exactly 64 or 128
lowercase hex characters. An unset var is still allowed — the dependent manifest entry is simply
skipped, unchanged from before.

`signature` is computed over the canonical JSON (sorted keys, no whitespace, `signature` field excluded) of every other field, using an Ed25519 private key held only as the `CONXA_MANIFEST_SIGNING_KEY` env var — never in CI. The runtime verifies it against a public key baked into the host exe at build time; a failed verification is treated exactly like a network failure (fall back to the last verified cache, or skip entirely on first run). `skill_packs[].files` is deliberately empty — skill content is delivered through the existing per-company delta-sync (§5.9) which is Bearer-token-gated per company, not broadcast in a public manifest.

**POST /api/v1/admin/component-versions/{component}** — CI (after host/app build) and `release_routes.py` (after a skill is Released/Deployed — see §5.1d; **not** at publish time) write a component's version record here; the manifest is recomposed and re-signed immediately after. `component` is `conxa_runtime`, `conxa_app`, or `skill_packs:{company}:{skill}`. Requires `Authorization: Bearer <CONXA_ADMIN_TOKEN>`.

**Deprecated shims** (kept for runtimes that haven't picked up the manifest-driven self-updater): `GET /api/v1/updates/conxa-runtime-manifest` and `GET /api/v1/updates/conxa-app-manifest` now derive their response from the same `component_versions` KV data instead of process-local globals.

**App zip URL rewrite:** `_compose_manifest` rewrites `conxa_app` zip URLs from `github.com/.../releases/download/...` to `{SKILL_API_BASE_URL}/api/v1/updates/artifact/{tag}/{filename}` before signing (no-op when `SKILL_API_BASE_URL` is unset). The route allow-lists `app-vX.Y.Z` tags and `conxa-app-app-vX.Y.Z.zip` names only. `GET /manifest.json` recomposes once if the cached manifest still holds a GitHub URL.

**KV namespaces:** `component_versions` (keys: `conxa_runtime`, `conxa_app`, `skill_packs:{company}:{skill}`) and `manifest` (keys: `current` — the composed+signed manifest; `skill_pack_index` — a list of `{company}:{skill}` identifiers, maintained because the filesystem-fallback KV store hashes keys and can't recover the original string, so skill entries can't be discovered by scanning `component_versions` directly; `minimum_versions`, `compatibility` — operator-set floors/gates).

## 5.9 Skill-Pack Delta Sync

**GET /api/v1/skill-packs/{company}/delta?since={json-map}** (legacy, permanent) and **GET /api/v1/workflows/{installer_version}/{company}/skill-packs/delta?since={json-map}** (versioned, §5.1a) — identical contract, both delegate to `_delta_impl()`/`_build_delta()`. The answer also carries `group_apps`: `{group_id: [{id, name, login_url, signup_url}]}` for the groups the token may run (`group_apps_routes.apps_by_group`); `runtime/app/sync.js` mirrors it into `pack.json` `groups[].apps`, keeping what the computer learned for an app it still has. `{installer_version}` is validated but not yet branched on — reserved for a future skill-pack wire-format generation, not dead code.

`since` is a JSON-encoded map of `{skill_slug: last_known_version}` (URL-encoded), letting each skill be compared and shipped independently instead of one shared pack-wide version — republishing one skill never triggers a redownload of the others (see `_skill_version()`/`_build_delta()` in `skillpack_update_routes.py`).

The delta response's `skills` array is the **authoritative full skill list** for the company — `runtime/sync.js` writes it back into local `pack.json.skills` on every successful fetch (whether or not anything changed), which is how a new computer (whose `pack.skills` starts empty) and a skill added later both reach `skill_loader.js`'s registry. This is also the entire mechanism behind archiving a skill (§5.1d): archive removes the slug from the cloud `pack.json`, so it simply has no entry in the next delta response, and the runtime's post-sync `pack.skills = serverSkillNames` write drops it from the local list too — no separate "removed" action exists. The skill's files stay on disk under its own `{group}/{slug}/` directory; `skill_loader.js`'s `loadSkillRegistry`/`loadSkillRegistryFromCache`/`hotReloadSkill` all filter strictly against `pack.skills`, so a skill present on disk but absent from that list is never indexed, listed, or executable.

Authentication: `Authorization: Bearer <machine token>`, the per-person `cxa_…` token from `POST /computer-sign-in`. The answer holds only workflows in groups that person may run. A revoked person gets an empty list, never an error, so the computer empties. A token for another company: 401 `invalid_sync_token`. No token: 401 `sign_in_required` (skipped in local dev, `SKILL_AUTH_REQUIRED=false`).

Response:
```json
{
  "skills": [
    {"name": "invoice-automation", "version": "v1.2.0", "action": "update", "group": "grp_a1b2c3",
     "files": [{"path": "execution.json", "sha256": "abc123...", "content_base64": "..."}]},
    {"name": "approval-workflow", "action": "no_change", "group": "_default"}
  ]
}
```

`group` is the skill's directory slug from `pack.json`'s `skill_groups` map (falling back to `"_default"`) — see "Compiled skill-pack layout" above for how that slug is derived from the group's `id`+name — telling `runtime/sync.js` which nested `skill-packs/{company}/{group}/{skill_slug}/` directory to write into (§2.2, `docs/TRD.md` §5.3) — present on both `"update"` and `"no_change"` entries since a "no_change" skill on a company that hasn't republished since group-nesting shipped still needs its group reported so the client's next `since` computation stays correct. `_build_delta()` falls back to a company's old flat `skill-packs/{company}/{skill_slug}/` cloud-storage location if the nested one doesn't exist yet (packs published before this feature), so already-published companies keep syncing without needing to republish.

Each skill's version is read from `component_versions` KV (`skill_packs:{company}:{skill}`, written at publish time), falling back to the shared `pack.json.skill_pack_version` for packs published before independent per-skill versioning existed.

The answer also carries `plan: {plan, active, paid_until}` (§11).

## 5.9a Engine registrations: read and revoke

**GET /api/v1/telemetry/runtimes?limit=100&offset=0** (authenticated, workspace-scoped) — paginated `runtime_registrations` for the caller's workspace. `limit` clamps to 1–500 (default 100), `offset` clamps to ≥0. `stale_count`/`version_distribution` are computed over the **full** filtered set (not just the returned page) so they never undercount past page one. Each row gets a computed `status` (`revoked` | `active` | `stale`) alongside the existing `stale` bool. Response adds `total`, `limit`, `offset` to the pre-existing `registrations`/`stale_count`/`version_distribution` shape. Pagination is an in-process slice over `db_list` — not a DB-level query — a deliberate simplification good to roughly 10k rows per workspace; revisit if that changes.

**POST /api/v1/telemetry/runtimes/revoke** (owner/admin) — `{install_id}` → sets `revoked: true` on every `runtime_registrations` row for that `install_id` within the caller's workspace. **This is a dashboard label only** — this registry carries no limit, and revoke never touches `_delta_impl` (skill sync), `post_telemetry_runtime_start` (phone-home), or execution. There is no un-revoke endpoint; a reinstall generates a fresh `install_id` (`runtime/install_identity.js`) that registers clean.

Dashboard: `conxa-cloud/frontend/src/FleetPage.tsx` (route `/fleet`).

## 5.9b Bug Report Submission (Manage → Report a bug, 2026-09-24)

**POST /api/v1/bug-reports** (authenticated) — `{description, page_url?, contact_email?, attachments?: [{filename, content_type?, content_base64}]}` → `{ok: true}`. Sends the report as an email via Resend's HTTPS API (`app/api/bug_report_routes.py`); no DB row is written — this is a stateless mailer, not a stored ticket. `resend_api_key`/`bug_report_to_email` unset → `503 bug_reports_not_configured`. More than 5 attachments, or their combined decoded size over `bug_report_max_bytes` (25MB default) → `413`. A Resend send failure → `502 bug_report_send_failed`.

Not routed through the Next.js `/api/v1/*` proxy: the dashboard page (`ReportBugPage.tsx`) posts straight to the backend using `NEXT_PUBLIC_API_ORIGIN` + a client-fetched Clerk bearer token, so a large screen recording never hits that proxy's ~4.5MB request cap. `app/api/security.py`'s `_body_limit_for_path` raises the body-size ceiling for this one path to 35MB (25MB raw · ~4/3 base64 overhead) rather than reusing the much larger build-artifact cap.

Chosen over SMTP because the backend runs on Render's free plan, which blocks outbound SMTP ports (25/465/587); Resend sends over plain HTTPS instead. `bug_report_from_email` defaults to `onboarding@resend.dev`, which sends without a verified domain but only to the Resend account owner's own address — see TODO.md for verifying a real sending domain before wider production use.

**From a run (2026-12-25):** the app's `my_run_report` command takes one run (`workspace_id, skill, name, ok, message, at?, steps?, inputs?`) and returns `{log}`: text with the workflow version, app and engine versions, run id, step lines, the run's reply without its Outputs block, and the engine log lines of that `run_id` (`conxa_compile/running/run_report.py`). `inputs` is used only to hide those values. It sends nothing; the edited text goes as the attachment `run-log.txt` of `report_bug`.

## 5.10 Backend JSON-RPC Protocol (Build Studio)

**Protocol:** Newline-delimited JSON over stdin/stdout.

Request:
```json
{"id": "req_abc", "type": "compile", "payload": {"session_id": "...", "workflow_id": "...", "skill_title": "Submit Expense"}}
```

Result:
```json
{"id": "req_abc", "type": "result", "result": {"skill_id": "skill_...", "version": 2, "step_count": 8}}
```

Error:
```json
{"id": "req_abc", "type": "error", "code": "compile_credit_limit_exceeded", "message": "Monthly compile credits are exhausted for this workspace."}
```

Streaming event:
```json
{"type": "event", "id": "req_abc", "phase": "compile_step", "step": "selectors", "status": "running"}
```

---

## 5.10a Human Review Copilot RPCs (BUILD-26)

Seven `cmd_*` commands on the protocol above (eight since stage g adds `copilot_load_session`),
all Build-Studio-local (§5.10) — none of them routes are added under `/api/v1`, this is stdio
JSON-RPC only.

**`get_failure_evidence`** — `{"skill_id": "skill_...", "run_id": "run_abc123"}` (run_id optional;
falls back to `Workflow.last_test_run_id`) →
```json
{"evidence": {
  "skill_id": "skill_...", "run_id": "run_abc123", "failed_step_key": "h2#1",
  "compile_status": "ok", "second_opinion": [...], "archived_steps": [...],
  "runtime_evidence": {"message": "...", "failed_at": 1, "inventory": [...], "recovery_trail": [...],
                        "failure_screenshot_path": "C:\\...\\failure.jpg", "pre_step_screenshot_path": null,
                        "observed_overlays": [{"overlay_id": "a1b2c3d4e5f6", "step_index": 1, "step_key": "h2#1",
                                                "dismissed": true, "container": {"tag": "div", "signal": "#cookie-banner"},
                                                "controls": [{"tag": "button", "role": "button", "name": "Accept", "testid": "accept-btn"}]}]},
  "steps": [{"step_key": "h1#1", "step_index": 0, "description": "...", "intent": "...",
             "compile_report": {"available": true, "confidence": 0.9, "warnings": []},
             "recorded_event": {"post_condition": {...}, "state_change": {...}},
             "edit_history": [...]}, ...]
}}
```

**`copilot_turn`** — `{"skill_id": "skill_...", "message": "why did step 2 fail?", "transcript": [{"role": "user"|"assistant", "text": "..."}]}` →
```json
{"reply": "Step 2 failed because an overlay covered the Submit button...",
 "proposals": [{"id": "6f1e...", "step_key": "h2#1", "command": "patch_step",
                "field": "validation.assertions", "patch": {"validation": {"assertions": [...]}},
                "why": "...", "evidence_refs": ["h2#1"], "preview": {"before": [...], "after": [...]}}]}
```
Errors: `invalid_input` (empty message), `skill_not_found`, `human_edit_pool_exceeded` /
`quota_exceeded` / `cloud_unreachable`.

**Context sent to the model (BUILD-26 stage g)** is now a capability manifest (what step kinds
exist and what the runtime does with each — `capability_manifest.py`) plus a compact workflow
digest (`evidence.py`'s `detail="digest"` — every step, no heavy fields), not the old always-full
evidence dump. The model may ask for detail it needs via a `need` array in its own response —
`{"tool": "expand_step"|"get_step_screenshot"|"get_failure_evidence"|"get_edit_history"|"list_workflows", "args": {...}}`
— resolved server-side and fed back for up to 2 extra rounds before `copilot_turn` returns. This
is internal to the `copilot_turn` call; the caller never sees a `need` array itself, only the
final `{reply, proposals}`.

**A second proposal kind (BUILD-26 stage f)** may appear in the same `proposals` array —
`command: "insert_overlay_branch"`, built from an overlay the runtime actually observed during a
test run (`overlays.jsonl`, below), never a selector the model invented:
```json
{"id": "9a2c...", "step_key": null, "command": "insert_overlay_branch",
 "primitive": "try_dismiss", "overlay_id": "a1b2c3d4e5f6", "after_step_key": "h1#1",
 "patch": {"intent": "try_dismiss_interstitial",
           "branch": {"candidates": ["internal:testid=[data-testid=\"accept-btn\"]", "#cookie-banner"],
                       "timeout_ms": 1000},
           "recovery": {...}},
 "nested_step": null,
 "why": "seen dismissing a step on run r_abc123", "preview": {"before": null, "after": "Insert try_dismiss after step h1#1"}}
```
For `primitive: "if_present"`, `patch` carries `{intent: "dismiss_if_present", target: {primary_selector: <overlay container signal>, fallback_selectors: []}}` and `nested_step` carries the one
click step's `{target, identity_bundle, intent, semantic_description}` to insert into its branch
body. `identity_bundle` in `nested_step` is built by `editor/overlay_identity.py::
bundle_from_descriptor` — see TRD §7.4 for the durability/orthogonality reuse and why
`source: "runtime"` is a new `IdentitySignal.source` value.

**Streaming (BUILD-26 stage c).** While `copilot_turn` is in flight, the connection also carries
zero or more `event` frames ahead of the final `result` — `{"type": "event", "id": "<rid>", "phase": "copilot_delta", "text": "Step 2 "}` — one per chunk of the reply as the model generates it
(see §7.2a of the TRD for the two-call streaming design behind this). A caller that ignores
`event` frames entirely is unaffected: the final `result` frame still carries the complete
`{reply, proposals}` shown above.

**`accept_copilot_proposal`** — `{"skill_id": "skill_...", "step_key": "h2#1", "patch": {...}, "proposal_id": "6f1e..."}`
→ the exact `WorkflowRevalidationResponse` shape `patch_step` returns (§5.10, `{skill_id, meta, workflow, revalidation, can_undo, can_redo}`), since this command delegates to `cmd_patch_step` internally after resolving `step_key` to the current `step_index`. Error `proposal_stale` if the step no longer exists.

**`accept_copilot_proposal` for an `insert_overlay_branch` proposal (stage f)** — same command
name, payload shaped like the proposal object above (`command: "insert_overlay_branch"`,
`primitive`, `overlay_id`, `after_step_key`, `patch`, `nested_step?`, `proposal_id`) instead of
`{step_key, patch}`. Composes `cmd_insert_step` + `cmd_patch_step` (+ `cmd_insert_branch_step` and
a second `cmd_patch_step` for `if_present`'s nested click) internally — same
`WorkflowRevalidationResponse` return shape. Error `proposal_stale` if `after_step_key` no longer
resolves.

**`reject_copilot_proposal`** — `{"skill_id": "skill_...", "step_key": "h2#1", "proposal_id": "6f1e...", "field": "validation.assertions", "why": "..."}`
→ `{"ok": true}`. Changes no document; only appends a rejection line to `edits.jsonl` (§3.10). For
an `insert_overlay_branch` proposal, `step_key` is omitted and `overlay_id` is sent instead — the
rejection is logged against `"overlay:<overlay_id>"`.

**`copilot_verify`** (stage e) — `{"skill_id": "skill_...", "step_key": "h2#1", "proposal_id":
"6f1e...", "confirmed": false}` →
```json
{"status": "confirm_required", "irreversible_count": 1,
 "irreversible_steps": [{"step_key": "h5#1", "description": "Click \"Submit payment\""}]}
```
No build, no browser on this branch. Call again with `confirmed: true` to actually rebuild
(`cmd_build_skill_package`) and retest (`cmd_test_workflow`) the workflow, streaming both
commands' own progress plus a `{"phase": "copilot_verify", "text": "..."}` event on the same `rid`
channel, then →
```json
{"status": "verified", "verdict": "fixed" | "still_failing" | "progressed", "run_id": "run_...", "message": "Done. URL: ..."}
```
or `{"status": "cancelled", "run_id": "run_..."}` if the reviewer cancelled mid-run — no verdict is
written for a cancel. Every non-cancelled verdict appends one line to `edits.jsonl` via
`edit_log.py::append_verification` (§3.10).

**`copilot_save_session`** — `{"skill_id": "skill_...", "transcript": [{"role": "user"|"assistant", "text": "..."}]}`
→ `{"ok": true}`. Called by the renderer's "new session" button before it clears the conversation
in-memory — appends one line (`{ts, skill_id, messages}`) to `{CONXA_DATA_DIR}/skills/{skill_id}/copilot_sessions.jsonl`
(mirrors `edits.jsonl`'s append-only shape, §3.10) so the outgoing conversation isn't silently
lost. A no-op for an empty transcript; fails silently on a disk error (never blocks starting a
fresh session) — see `conxa_compile/editor/copilot_sessions.py`.

**`copilot_load_session`** (stage g) — `{"skill_id": "skill_..."}` → `{"messages": [{"role": "user"|"assistant", "text": "..."}]}`.
Reads the LAST line of the same `copilot_sessions.jsonl` `copilot_save_session` writes — an
archive that was write-only before this. `[]` when there is no archive yet, or when the last line
is corrupt and no earlier valid line exists. Called once by `copilotStore.ts::ensureFor` the first
time a skill's panel opens in a session, so a reviewer resumes their last conversation instead of
always starting cold.

**A third proposal kind — typed structural ops (stage g)** may also appear in `copilot_turn`'s
`proposals` array — `command: "structural_op"`:
```json
{"id": "c4a1...", "command": "structural_op", "op": "insert_step", "action_kind": "agent_span",
 "after_step_key": "h1#1", "fields": {"value": "Did the payment go through?"},
 "identity_from_step_key": null, "why": "...", "evidence_refs": ["h1#1"],
 "preview": {"before": null, "after": "Insert agent_span after step h1#1"}}
```
`op` is one of `insert_step` (`action_kind`, `after_step_key`, `fields?`,
`identity_from_step_key?` — required and re-validated whenever `action_kind` needs a page
target), `delete_step` (`step_key`), `move_step` (`step_key`, `after_step_key`), `update_inputs`
(`inputs`, the full replacement list), `replace_literals` (`find`, `replace`). Every op requires
non-empty `evidence_refs`.

**`accept_copilot_proposal` for a `structural_op` proposal (stage g)** — same command name,
payload `{"skill_id": "skill_...", "command": "structural_op", "proposal_id": "...", "ops": [<one or more op objects, same shape as above minus id/command/why/evidence_refs/preview>]}`.
Applies every op in `ops` as ONE all-or-nothing batch through the same `cmd_*` RPCs a manual edit
uses (`insert_step`, `patch_step`, `delete_step`, `reorder_steps`, `update_workflow_inputs`,
`replace_literals`) — same `WorkflowRevalidationResponse` return shape as the other two accept
paths, but collapsed to exactly ONE `can_undo` entry regardless of how many ops the batch
contained. Any op failing (most commonly `proposal_stale` — a named `step_key` no longer exists)
aborts the whole batch and restores the document to its pre-batch state; no partial batch is ever
left applied.

---

## 5.11 Legal Acceptance (Build Studio Terms & Privacy)

Build Studio blocks on these routes after sign-in: it reads the current legal version, checks whether the signed-in user has accepted it, and records the acceptance. All four are Clerk-authenticated — an acceptance is only evidence if the accepting party is identified, so there is deliberately no unauthenticated variant. Backed by the `legal_acceptances` KV namespace (§7) and mirrored into the dashboard Audit page as the `legal.accepted` action.

The document text itself is frozen in `conxa-cloud/backend/app/legal/{terms,privacy}-{version}.md` — a rendered copy of the published docs page — and its SHA-256 is what an acceptance record points at. **Changing the terms means adding a new dated pair of files and bumping `CURRENT_LEGAL_VERSION`, never editing a snapshot in place**: the version bump is what re-prompts every user, and the frozen file is what proves which words they were shown.

**`GET /api/v1/legal/current`**
```json
{
  "version": "2026-08-29",
  "documents": [
    {"id": "terms", "title": "Terms And Conditions", "url": "https://www.conxa.in/docs/terms", "sha256": "…"},
    {"id": "privacy", "title": "Privacy Policy", "url": "https://www.conxa.in/docs/privacy", "sha256": "…"}
  ]
}
```

**`GET /api/v1/legal/acceptance`** → the caller's own status:
```json
{"version": "2026-08-29", "accepted": true, "accepted_at": 1756400000.0, "record_id": "legal_1756400000000"}
```

**`POST /api/v1/legal/acceptance`**
```json
{"version": "2026-08-29", "document_hashes": {"terms": "…", "privacy": "…"}, "app_version": "1.4.2"}
```
Returns `{"accepted": true, "record": {…}}`. The client IP is taken from the first `x-forwarded-for` hop (Render fronts the app with a proxy), and the machine identifier from the `X-Conxa-Machine` header Build Studio already sends. **409 `legal_version_mismatch`** if the submitted version or either document hash does not match what the server serves — a client can never record acceptance of text this server did not hand it. Idempotent: a repeat POST returns the first row unchanged.

**`GET /api/v1/legal/acceptances`** — admin-only (`require_admin`), every acceptance row for the caller's workspace. This is the evidence export.

## 5.12 Conversation commands (BUILD-37, 2026-10-18)

Studio stdio RPC (`handlers/conversation.py`), not cloud HTTP. Thread ids are `wf:<workflow_id>` or `chat:<chat_id>`.

| Command | Payload | Result |
|---|---|---|
| `chat_list` / `chat_create{title?}` / `chat_rename{chat_id,title}` / `chat_delete{chat_id}` | | `{chats}` / `{chat}` / `{chat}` / `{deleted}` |
| `thread_load{thread_id, before?, limit?}` | `before` = index into the folded list | `{items, start, total, has_more, cursor, thread_id}` + `chat` or `{workflow, lifecycle}` |
| `thread_turn{thread_id, message?, turn_id?, anchor?, card_id?, choice?, action?, replaces?}` | a message, or an answer to a card; `replaces` = id of the person's last message (Edit and resend; `invalid_input` unless only plain replies followed it) | `{turn_id, status: done or cancelled, reply, items[, result]}` |
| `thread_cancel{turn_id}` | | `{cancelled}` |
| `thread_new_conversation{thread_id}` | appends a `new_conversation` divider; waits for a running turn | `{item}` (`null` when nothing was said since the last divider) |
| `card_action{thread_id, card_id, action, payload?}` | `pending_change`: apply / undo / dismiss; `draft_workflow`: create / create_and_record / edit_details / dismiss; `error`: retry | `{ok, ...}`; draft: `{workflow_id, start_recording}` or `{needs, open_form}` |
| `get_lifecycle{workflow_id}` / `list_lifecycles` | | `{lifecycle}` / `{lifecycles}` |

Events (id = request id): `thread_item{thread_id, item}` (an appended item, or a card's new revision; an item of kind `retract` carries `ids` the screen drops), `thread_delta{thread_id, turn_id, text}`, `thread_turn{thread_id, turn_id, status: started or queued}`.

`lifecycle = {stage, substate, glyph (ok, warn, fail, run or none), note, allowed_actions, rows[{label,kind,note}]}`. Item shape: `{id, ts, kind, ...}`; cards add `card_id, revision, card_type, state, refs, ...`. Card types so far: `pending_change` (`proposal`, `preview`, `why`, `undo_steps`, `applied_version`), `draft_workflow` (`draft{name,group,starting_page}`), `error` (`code`, `body`).

**Sign-in and recording commands (BUILD-38).** `flow_begin{workflow_id}` (sign in first if an app the workflow uses has no saved sign-in, else record; reports `already` if one is running), `flow_sign_in_done{workflow_id, card_id, force?}` (saves the sign-in for the group, then goes on to recording; an unconfirmed sign-in keeps the window open and revises the card with a `note`), `flow_sign_in_cancel`, `flow_pause_recording`, `flow_resume_recording`, `flow_finish_recording` (also “Save N actions” after a closed browser), `flow_discard_recording`, `flow_set_varies{session_id, sequence, varies: true|false|null}`, `recording_rows{session_id}` → `{rows, varies, paused}`. Each wraps the existing `start_group_app_auth` / `finish_group_app_auth` / `start_recording` / `stop_recording` / `cancel_recording` and writes its card and event row only after the wrapped command returned. Event `recording_event{session_id, workflow_id, row{sequence, kind, text, value, can_vary, tab}, count}` (not persisted). Cards: `sign_in` (`waiting`, `saved`, `cancelled`; fields `app_name`, `login_url`, `group_name`, `note`, `can_force`) and `recording` (`recording`, `paused`, `saving`, `saved`, `discarded`, `browser_closed`; fields `started_at`, `host`, `count`, `duration_seconds`, `warnings`). `create_workflow` no longer accepts `task_description` (it is filled from the model's summary after understanding) and writes the thread's first event (“Workflow created”). New file: `data/sessions/<session_id>/hints.json`.

**Compile and Clarify (BUILD-39 / BUILD-32).** An answered `chosen_values` question runs the editor command `parameterize_literal{skill_id, literal, name, default}` (internal to the Clarify card; logged with `source="clarify"`) which rewrites the literal to `{{name}}` in navigate `url` and `entity_binding.identifier` only and declares the input; `lifecycle.allowed_actions` omits `test` while any asked question is open (`clarify_store.summary().open`). The description check is not an LLM task of its own: `workflow_review` also returns `understanding` (`{goal_summary, coverage, values[]}`, stored as `compile_report.understanding` with `for_task`) and `loop_copy`. `clarify.json` question statuses are `open`, `queued`, `applying` (an answer is being applied; carries `base_version` and `applying_since`), `answered` and `skipped`; a `building: true` marker with no questions means a compile's check was cut short and is rebuilt when the workflow opens. `flow_compile{workflow_id}` (also started in the background by `flow_finish_recording`; pass `auto_compile: false` to opt out). Cards: `compile` (`queued` with `position`, `ahead_name`, `ahead_workflow_id`; `running`/`done` with `rows[{key,label,status,detail}]`, `credits_left`, `step_count`; `out_of_credits`; `failed` with `error`, `failed_stage`, `refunded`; `deferred`; actions `retry`, `compile_later`), `clarify_question` (`question_id`, `question_kind` = coverage | chosen_values | upload | fork | known_popup | confirm | values | popup | done_when, `title`, `body`, `choices[{id,label,detail,selected}]`, `multi`, `index`, `total`; states `open`, `applying`, `answered` + `receipt`, `skipped`, `failed` + `error`; `card_action` `choose` with `payload {choice}` or `{selected: [...]}`, and `skip`), `workflow_summary` (`summary{name, version, recorded_actions, steps, added_steps, inputs, uncertain, step_names, done_when}`). `data/workflows/<id>/clarify.json`: `{skill_id, version, recorded_actions, added_steps, step_count_at_compile, questions[{id, kind, title, body, choices, multi, step_keys, status, answer, receipt, card_id}]}`. Edit-log `source` gains `"clarify"` (and, later, `"auto_fix"`). The compile sub-step event `compile_log` is forwarded to observers with `step_index`.

**Test, auto-fix and approval (BUILD-40).** `flow_test_prepare{workflow_id}` (posts or reuses the open `test_inputs` card), `flow_test_run{workflow_id, card_id, inputs, guard (default true), show_browser}` (runs in the background; refuses missing required inputs with `inputs_required` and a second concurrent test with `test_in_progress`), `flow_test_decision{workflow_id, decision: run_rest|yes|end_here}` (answers a paused test; `not_waiting` if nothing is), `flow_test_stop`, `flow_approve{workflow_id, card_id}` (needs a passing card and `last_test_status == passed`, else `not_passed` / `test_required`), `flow_autofix_stop`, `flow_investigate{workflow_id}` (finds why the last test failed and posts a plain-words reason plus one change card; applies nothing), `get_studio_settings` (read only: `stale_code`, `engine_version`, `unlocked_sign_ins`). `cmd_test_workflow` gains optional `guard` plus in-process hooks (`_phase_hook`, `_guard_hook`, `_review_hook`) and a new result status `stopped_at_guard` / `previewed` (neither is a pass and neither writes `last_test_*`); `cmd_build_skill_package` gains `for_test` (skips the sign-off gate). Cards: `test_inputs` (`inputs[{id,label,type,options,required,value}]`, `irreversible[]`, `irreversible_count`, `guard`, `show_browser`, `version`, `step_count`; states `open` → `submitted`), `test_run` (`rows[{index,name,status,destructive}]`, `attempt`, `auto`, `guard`, `step_total`; states `running`, `waiting_guard` (`paused_before`, `remaining`, `ran`), `waiting_confirm` (`prompt`), `passed` (`steps_ran`, `seconds`, `irreversible_ran`, `approved`, `approved_version`), `failed` (`error`, `failed_step`, `nothing_sent`), `ended_before_irreversible`, `stopped`, `previewed`), `autofix` (the find-the-cause card: `phase`, `reason`; states `running`, `done`, `no_fix`, `stopped`, `failed`, `interrupted`; old threads may still hold `attempt`, `max_attempts`, `changes`, `passed`). Applying a `pending_change` card while the newest `test_run` card is `failed` re-tests at once with the guard on. In-memory flag `investigating` replaces `autofix_attempt`; lifecycle action `investigate` replaces `autofix` / `resume_autofix`. Runtime: `execute_skill` accepts `_pause_before_irreversible` and `_guard_release` (Studio only); the pause result carries `_meta["conxa/guard"] = {step_index, step_intent, remaining_irreversible, run_id}`; the app layer's `version.json` gains `capabilities: ["test_guard"]`. Edit-log `source` `"auto_fix"` is no longer written (old logs may contain it).

**Connection and states (BUILD-43).** `cloud_ping` → `{online: bool, ms?: int, detail?: str}` (never raises). `cmd_test_workflow` result status `needs_sign_in` (`message`, `run_id`, `failed_at`) when the runtime's response carries `_meta["conxa/session_expired"] = {run_id, step_index, apps, not_started?, launch_failed?}` (`not_started: true` = refused before step 1, nothing ran; `launch_failed: true` = the sign-in window never opened; a followed run's `get_execution_status` record carries the same as `sign_in`); the `test_run` card gains state `needs_sign_in` (`steps_ran`, `seconds`, `detail`; `actions: ["test_again"]`), the lifecycle substate `sign_in_expired` (stage `test`, ▲) while the runtime-state flag `sign_in_expired` is set, and `flow_test_run` never starts auto-fix for it. Electron IPC (not backend commands): `engine:status` → `{state: running|restarting|stopped}` (also pushed as an event), `engine:restart` → bool, `engine:diagnostics` → text; exposed as `window.conxa.engine`.

New LLM tasks (shared engine `conxa_core/llm/client.py`, so the cloud must be deployed with it): `studio_chat_reply` (streamed prose), `chat_map_answer`, `thread_summarize`, `studio_chat_actions` (JSON).

**Test resilience (gap analysis G11).** New command `flow_sign_in_then_test{workflow_id}` (workflow must be compiled; returns `{next: "sign_in" | "test"}`). `test_run` and `autofix` cards gain the state `interrupted` (action `test_again`). `patch_step` on a confirm-only `agent_span` question in front of an irreversible step is refused with `confirmation_guards_a_destructive_step` unless the edit keeps it confirm-only. New in-memory flag `retest_after_sign_in`. **Segments and evidence (gap analysis G6/G10).** `execute_skill` takes the internal `_stop_before_step` (integer, Studio only) and, when it parks, returns `_meta["conxa/stopped_at"] = {step_index, step_intent, run_id}`; the app layer advertises it as capability `stop_before`. `test_workflow` accepts `stop_before_step` and returns `status: "stopped_at_step"` with `stopped_at`, `stopped_intent`, `run_id`. New command `splice_segment{skill_id, segment_skill_id, from_step_key}` returns the usual skill response plus `replaced_from`, `added`, `stale_answers`. `clarify.json` questions may carry `stale: true`. `test_run` failed cards gain `failure_image` (a `conxa-asset://local/sandbox-evidence/<run id>/_evidence/<name>.jpg|png` address). **Extract, `run_if`, `on_missing` (gap analysis G4/G5).** `SkillStep` gains `extract` (`{source: text|value|attribute, attribute?, pattern?}`; the step's `value` is its output name) and `run_if` (`{input, op: not_empty|equals|not_equals, value?}`); an entity-bound step may carry `on_missing: "skip"`. Execution step shapes: `{type: "extract", selector | identity_bundle, output_name, extract}`, any step may carry `run_if`, a bound step `on_missing`. `execute_skill`'s success result adds, only when a step extracted something, an `Outputs:` text block (`  name: value` lines) and `structuredContent: {outputs: {name: value}}`; a skipped step adds a `Skipped because ...` block and a warning. `ActionKind` gains `extract`. The app layer's `version.json` capabilities gain `outputs` and `run_if`. New command `flow_capture_value{workflow_id, card_id, on?}` (recording card must be `recording`). `test_run` cards gain `outputs{name: value}` once passed. New Clarify question kind `output` (`output_name`; answer `keep` | `remove`, remove deletes the extract step). **Compile accounting (gap analysis G7/G8).** `compile_report` gains `events_total` (recorded events handed to the compiler) and `dropped[{sequence, pass: cleanup|navigation_folded, action}]` (capped at 200). `clarify.json` questions may have `status: "queued"` (held back past the first five; `clarify_store.summary()` returns `queued`). `data/sessions/<id>/second_opinion.json` is `{key, raw}`, the model's pinned second-opinion answer for that recording. **Conversation-driven actions (gap analysis G2/G9).** New card types: `confirm_action` (`action`, `label`, `describe`, `slots`; states `open` → `running` → `done`/`failed` + `receipt`, or `dismissed`; actions `confirm`, `cancel`) and `action_link` (`action`, `target` = edit | publish | workflow | details, `workflow_id`, `title`; state `open` → `opened`; action `open`). New command `flow_do_action{workflow_id, action, slots?}` runs a `kind: "flow"` entry of `conversation/actions.ACTIONS` and returns `{ok, message}`; `thread_turn` now also returns `routed: <action id>` when a typed command was routed. New LLM task `chat_route_intent` (text; `{user_text}` = JSON `{actions[], input_names[], message, workflows?[]}` in, `{action, slots}` out, `action` must be one of `actions` or `chat`).

**Follow-ups to the conversation roadmap (BUILD-49..53).** *Execution steps* gain `source_step_key` (the document step they came from; the runtime echoes it on every `test_phase` entry so a failed row maps back to a step). *Manifest* gains `required_capabilities: [..]` (names from the app layer's `version.json` `capabilities`: `date_offset`, `ask_missing`, `templated_click`, `variant_branch`; the runtime refuses a pack whose capability it lacks — `required_runtime` compares the host exe, not the app layer). New capabilities: `outputs` schema on per-skill tools, `date_offset`, `ask_missing`, `templated_click`, `loop_guard`, `variant_branch`. *Step fields:* `handler_hints.date_picker.date_offset_days` (int; the date is today plus N and the step takes no input), `on_missing` accepts `"ask"` (pauses like a hand-over), a `wait_for_one_of` with `branch.flow: true` (options are `{selector, identity_bundle, steps}`; the chosen option's steps run as full steps and a failure fails the run), identity-bundle text signals and fingerprint text may hold `{{input}}` (clicked item that changes each run). *compile_report.dropped* entries are `{sequence, pass: cleanup|navigation_folded|choice_collapsed|date_collapsed, action, value?}`. *Clarify question kinds* added: `dropped_value`, `test_followup`, `relative_date`, `skip_when_empty`, `missing_item` (all advisory, never blocking); `missing_item` answers `skip|ask|fail`. *Cards:* `record_plan` (`steps[]`, read-only); the `recording` card's `refs` may carry `segment_from` (step key) and `segment_mode` (`replace|branch`). *Commands:* `flow_rerecord_from{skill_id|workflow_id, step_key|step_index, mode}`, `set_date_offset`, `branch_segment`, `compile{segment:true}`, `test_workflow{handoff_park:true}` (returns `handed_off_run_id`), `start_recording{adopt_run_id}` (the recording takes the panel run's id as its session id). Runtime args: `_handoff_park` (Studio only; result `_meta["conxa/handed_off"] = {run_id, step_index}`). Browser-panel control op `adopt_view{runId, kind, viewport}` → `{tabId, targetId}`. LLM task `record_plan` (`{user_text}` in, `{steps[]}` out).
New data: `Workflow.task_description`; `data/workflows/<id>/thread.jsonl`; `data/workflows/<id>/clarify.json` (BUILD-32 questions and answers, plus `understanding: {goal_summary, coverage:{ok,note}, source: model|fallback|none}` — deliberately outside the skill document; `chosen_values` questions carry `items[{ref,name,literal,recorded}]` and a `recorded{name→literal}` map the test card pre-fills from); `data/chats/<chat_id>.jsonl` and `data/chats/index.json`.

## 5.13 `clarify.json` additions (BUILD-65)

`ledger` (`{slot: {qid, kind, facet, phase, status, choice?}}`: what answered or skipped questions settled, kept apart from `questions`), `ledger_report` (stage / rule / `{count, example}`: what the vacuity check and slot dedupe found), `limits` (`{kind: n}`: places past a per-kind cap; `understanding.json` also carries `limits.rows` / `limits.candidates`), `assumptions` (`[{qid, kind, title, default}]`, scoring `on`), `notes_routed`. Each question may carry `unknown` (`{facet, slot, found_at, safety_floor}`), `decision` (`{action, p, cost, score, reason, default}`), `memory` (`{choice: n}`), `assumed`, and a `deferred` status. `workflows/<id>/clarify_events.jsonl`: one value-free event per line (`shown`, `answered`, `skipped`, `reopened`, `test_failed`). `data/answer_memory.json`: `{host|kind|label: {choice: n}}`.
