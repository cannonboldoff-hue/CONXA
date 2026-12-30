# 2. Core Data Models

All models are Pydantic. Source: `packages/conxa-core/conxa_core/models/workflow.py`

**Cardinality: N Workflows per Workspace : 1 SkillPack per Workspace/Company**

Each workflow holds one login session + one recording. A workspace has one SkillPack that lists its published workflows; each workflow is built, versioned and released on its own.

## 2.1 Workflow

```python
class Workflow(BaseModel):
    id: str                    # UUID-like, e.g. "wf_abc123"
    slug: str                  # URL-safe workflow name, e.g. "expense-submit"
    name: str                  # Display name
    auto_name: bool            # True while the name is a temporary one the build may replace; any rename clears it
    owner_user_id: str         # Clerk user ID or "local"
    workspace_id: str          # Clerk org ID or "ws_local"
    group_id: str              # Owning WorkflowGroup — see 2.2. Every workflow has exactly one.
    target_url: str            # Entry URL for the target website
    protected_url: str         # URL captured after auth (e.g. dashboard URL)
    protected_url_marker_text: str  # Text that marks the protected area
    status: Literal["needs_auth", "ready", "error"]  # Derived from the owning group's app auth readiness
    # Single recording per workflow (inlined — no nested list).
    session_id: str | None     # Recording session ID for this workflow
    recorded_at: float | None  # Unix timestamp
    recording_status: Literal["recorded", "compiled", "error"] | None
    recording_duration_seconds: float | None  # Last event ts minus first, set at stop_recording — feeds the Cloud ROI baseline (§5.7a)
    skill_id: str | None       # "skill_{session_id}" after compilation
    edited_at: float | None    # Last edit timestamp
    last_test_at: float | None
    last_test_status: Literal["passed", "failed", "never"]
    last_test_error: str | None
    last_test_run_id: str | None  # BUILD-26 (a2) — points the Copilot's evidence bundle at
                                   # runs/{run_id}/_evidence/; set regardless of pass/fail/error,
                                   # not cleared by an edit (unlike last_test_status/error above)
    last_test_inputs: dict     # Inputs used in last test
    signed_off: bool           # Human review complete
    compile_status: Literal["ok", "review_needed", "failed"] | None
    compile_min_confidence: float | None
    compile_steps_with_warnings: int | None
    created_at: float          # Unix timestamp
    updated_at: float
```

**Status transitions:**
```
needs_auth → ready (after auth recording)
ready → error (auth lost or auth re-recording failed)
ready → (any recording_status) (during workflow recording/compilation)
```

## 2.2 WorkflowGroup / GroupApp

A business-domain folder ("Sales") that owns both a set of Workflows and the
applications those workflows sign in to. Auth is captured **once per app, at
the group level** — this replaced the old per-workflow `WorkflowAuth` field
(auth was previously captured once per workflow; now every workflow in a
group shares the group's app sessions). See `docs/TRD.md` §5.3 for the full
setup/recording/execution flow.

```python
class GroupApp(BaseModel):
    id: str                    # Stable slug, e.g. "salesforce"
    name: str
    login_url: str
    success_url: str           # Reaching this host = authenticated; "" = unset. May end in a literal
                                # "{}" wildcard ("anything after this"). Its host is also what maps a
                                # workflow / mid-run login wall to this app, so it must be the APP's host.
    captured_at: float | None  # Unix timestamp, None until authenticated
    storage_state_path: str    # Absolute path to this app's captured session (local only)
    last_error: str            # Most recent capture failure, if any
    check_note: str            # why the last probe was inconclusive ("" if it reached a verdict); never blocks recording
    person_confirmed_at: float | None  # 2026-11-15: set by "Save anyway" (the person said "I'm signed in" on a site Conxa
                                       # cannot check). An `unverified` probe then keeps checked_at; only `expired` clears it.
    learn_note: str            # why a recording could not learn this site's sign-in check; no retry until a new sign-in
    checked_at: float | None   # Unix timestamp of the last actual probe verdict (any
                                # check_group_sessions_sync call), None if never probed since
                                # capture. Distinct from captured_at ("a session file
                                # exists") — group_auth_status derives a `verified` flag
                                # from this (set + within a 600s TTL), so a `ready` badge
                                # doesn't silently mean "never actually tested."
    detect_warning: str        # Advisory. "" when auth_definition is set (below) — a learned
                                # definition detects sign-in on its own, success_url or not. Otherwise
                                # set when the last sign-in was saved without the recorder reaching
                                # success_url (closed by hand, or none set) — the runtime's generic
                                # ladder then has less to go on. Never affects `state`.
    auth_definition: dict | None  # Learned at Connect's Done (P0: Application Authentication
                                # Recording) — a contrast between a signed-in and a genuine
                                # signed-out observation of `login_url`, proven by a 3-way self-test
                                # before being saved. None for an app connected before this feature,
                                # or whose self-test never passed (the runtime falls back to its
                                # generic detection ladder for that app). See docs/TRD.md §5.3
                                # ("Learned per-app authentication definitions") and
                                # conxa_compile.sign_in.auth_learning's module docstring for the shape:
                                # {version, probe_url, signed_out: {final_path, markers,
                                # password_box}, signed_in: {final_path, endpoints}, session_keys,
                                # journey_hosts}, plus signed_in.doc_ok / signed_out.doc_denied (the
                                # page's own HTTP status) only when the two sides differ in class.
                                # Never a cookie value, a response body, or a query
                                # string/fragment — cookie *names* and method+path+status shapes only.

class WorkflowGroup(BaseModel):
    id: str
    slug: str
    name: str                  # "Default" is the migration target for ungrouped workflows
    workspace_id: str
    apps: list[GroupApp]
    created_at: float
    updated_at: float
```

Storage: `data/groups/{group_id}.json` (dual DB+file, same pattern as
Workflow) via `conxa_core/storage/group_store.py`; each app's captured
session lives at `data/groups/{group_id}/auth/{app_id}.json`.

`captured_at`/`storage_state_path` aren't only set by the explicit Connect
flow (`cmd_finish_group_app_auth`) — every workflow recording that uses the
app also refreshes them. `handlers/session.py::_refresh_group_app_sessions`
runs after a recording stops or is cancelled, splits the session the
recording ended with back into each app's own file (scoped to the cookie
domains/origins that app already owned), and re-saves it via
`set_group_app_auth` — so a session stays "captured" as long as it's still
being used, not just from the moment it was first connected. See
`docs/TRD.md` §5.3 ("Per-workflow recording gate + session write-back").

**Compiled skill-pack layout:** a WorkflowGroup's `id` also decides *where a
skill's files live on disk*, but the raw `id` (an opaque UUID) is never what
appears in the path — `pack.json` carries a `skill_groups` field
(`{skill_slug: group_dir}`, distinct from the `groups` array above — `groups`
is auth-app metadata, `skill_groups` is the path index) where `group_dir` is
the group's stable, readable slug (`{name}-{id[:8]}`, e.g. `sales-257c9ff0` —
the same scheme `group_store.create_group` uses for its own local slug) and
each skill is written to `skill-packs/{company}/{group_dir}/{skill_slug}/`
(the sentinel `"_default"` when a workflow's `group_id` is empty). Build
Studio's local build resolves this from the group's own `slug` field
(`skill_package_builder.py`'s `groups_payload`); the cloud's release fold-in
(`release_routes.py::_skill_dir_group`) derives the same shape from the
`skillpack_known_groups` registry, falling back to the raw `group_id` only if
the group's name isn't known yet. Auth resolution is untouched by this —
each skill's own `manifest.json` still carries the raw `group_id` for
matching against `groups[].id`. See `docs/TRD.md` §5.3 and §11.1 for the full
on-disk layout and delta-sync wire format.

Each skill's own `manifest.json` also carries `"unclaimed_hosts": [hostname, ...]` **only when non-empty** —
hostnames the recording visited that no `GroupApp` of its group covers (`group_store.unclaimed_hosts`,
AUTH-1; see `docs/TRD.md` §5.3 "Unclaimed hosts"). Advisory only: the runtime warns, it never gates on it.

It also carries `"popup_answers"` **only when non-empty**: how a person answered popups nobody recorded, newest first,
`[{"signature": {"title", "button_labels": [], "field_labels": [], "message_tokens": []}, "choice": "<button label>",
"fills": {"<box label>": "<text>"}}]`. The saved skill document holds the same list under `popup_answers`.

`POST /api/v1/workflows/{gen}/popup-answers` `{skill_slug, signature, choice, fills}` (anyone who may run the workflow)
answers `{version, status}`, `status` being `waiting_for_admin`, `already_waiting` or `already_live`. Errors: `404
skill_not_found`, `403 not_allowed_to_run_workflow`, `409 popup_answer_not_released`, `422 popup_choice_not_on_popup` /
`popup_choice_cannot_be_repeated` / `popup_signature_required`. The new version row has `status: "ready"` and `popup_notes`
(one sentence per answer); `origin` is `popup_answer`, or the waiting version's own when the answer was added to one. Audit
event `popup_answer_submitted`.

Each skill entry of the sync delta carries `forget_popups` **only when non-empty**: `[{id, signature, choice, fills}]`,
answers the admin rejected or rolled back (KV `skillpack_popup_forgotten`, key `{slug}:{skill_slug}`, newest 50).

Since 2026-12-26 a popup's `signature` also holds `exact` (64 hex characters over its title, text, buttons and boxes); an
answer without it is never repeated. The body takes `often` (`sometimes` or `always`) and `step_key`; an `always` answer is
stored with both, any other without. "Just once" is never sent.

`manifest.json` also carries `"learned_steps"` **only when non-empty**: what someone did by hand in a run,
`[{"id", "often": "sometimes"|"always", "step_key", "signature"|null, "steps": [...]}]`. `POST
/api/v1/workflows/{gen}/learned-steps` `{skill_slug, entry}` works like `popup-answers` (audit event
`learned_steps_submitted`). `conxa_core/learned_steps.py` allows plain page actions only; an entry with typed text, page words or an
undeclared risk is refused (`422 learned_steps_hold_page_text`, checked with `shareable`), other errors are `learned_step_not_allowed`, `learned_step_field_not_allowed`,
`learned_steps_required`, `learned_steps_incomplete` and `popup_signature_required`. The sync delta carries `forget_learned`
`[{id}]` (KV `skillpack_learned_forgotten`). A step may carry `may_be_missing: true` (never with `destructive`).

`manifest.json` also carries `"skippable_steps"` **only when non-empty**: `[{"step_key", "name"}]`, steps a person said to
skip when their button is not on the page. `POST /api/v1/workflows/{gen}/skippable-steps` `{skill_slug, step_key, name}`
works like `popup-answers` (same statuses and errors, audit event `skipped_step_submitted`). The sync delta carries
`forget_skips` `[{id, step_key, name}]` for rejected or rolled-back ones (KV `skillpack_skip_forgotten`).

A skill's `manifest.json` carries no per-skill app list. The runtime's group-auth gate
(`runtime/app/browser.js::getGroupAuthContext`) requires **every** `GroupApp` of the skill's
group (from `pack.json`'s `groups`) to be signed in before running it, and seeds the merged
session from every app in the group that has a saved session. (`required_apps` was removed
2026-09-25, AUTH-14 - see `docs/TRD.md` §5.3 "A group is the unit of sign-in"; an older
manifest's copy is ignored.)

**Platform tags (2026-08-23):** `Workflow.visited_hosts: list[str]` records the
hostnames a saved recording navigated, extracted from session events at
"Save Workflow Now" (`cmd_stop_recording`) — before any compile; a discarded or
empty recording clears it (`clear_recording`). `cmd_get_group` returns each
workflow with `used_apps: [{id, name}]` — every group app whose
`login_url`/`success_url` hostname matches the workflow's start URLs **or** its
`visited_hosts`, via the same `apps_for_workflow` matcher the
recording gate uses. The group page renders these as platform chips
(e.g. `Render` `Vercel` on one card). At execution time the same union drives
concurrency: the runtime adds every group app's host to the run's
`host_lock` set, so runs sharing any touched platform serialize while
disjoint-platform runs execute in parallel (see `docs/TRD.md` §4.6 and
§5.2a "Platform tags").

## 2.3 SkillPack (Workspace-Level, Shared)

```python
class SkillPack(BaseModel):
    workspace_id: str          # Clerk org ID or "ws_local" (unique key)
    display_name: str = ""     # Display name; cosmetic only
    status: Literal["idle", "building", "error"]
    build: SkillPackBuild | None  # Most recent build metadata
    installer: SkillPackInstaller | None
    created_at: float          # Unix timestamp
    updated_at: float
```

**Note:** One workspace has exactly one SkillPack, forever. All workflows in a workspace that are `signed_off=true` compile together into this single skill package. The workspace is the sole identity unit — there is no secondary "company slug" ownership model.

## 2.4 SkillPackBuild

```python
class SkillPackBuild(BaseModel):
    last_built_at: float
    output_path: str           # Path to skill-package/ folder
    version: str               # Semver, e.g. "0.1.0"
```

## 2.6 EntitlementUsage

Stored in KV namespace `entitlement_usage`, keyed by `workspace_id:YYYY-MM`.

```python
class EntitlementUsage(TypedDict):
    workspace_id: str
    period: str                         # UTC calendar month, e.g. "2026-06"
    compile_credits_used: int
    compile_input_tokens: int
    compile_output_tokens: int
    compile_requests: int               # proxied compile LLM requests
    human_edit_input_tokens: int
    human_edit_output_tokens: int
    human_edit_requests: int            # proxied Human Edit LLM requests
    created_at: str                     # ISO-8601 UTC
    updated_at: str                     # ISO-8601 UTC
```

## 2.7 CompileReservation

Stored in KV namespace `compile_reservations`, keyed by `reservation_id`.

```python
class CompileReservation(TypedDict):
    reservation_id: str
    workspace_id: str
    period: str
    amount: int                         # currently always 1
    status: Literal["reserved", "committed", "released", "expired"]
    workflow_id: str                    # The workflow being compiled
    session_id: str
    idempotency_key: str
    created_at: str
    updated_at: str
    expires_at: float                   # Unix timestamp
```

Production enforcement uses database transactions plus a Postgres advisory transaction lock. Local development uses the file/KV fallback with a process-local lock.
