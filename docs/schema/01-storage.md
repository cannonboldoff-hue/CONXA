# 1. Storage Architecture

Conxa uses a **dual-mode key-value store** abstracted in `packages/conxa-core/conxa_core/db.py`.

## 1.1 PostgreSQL Mode (Production)

Activated when `SKILL_DATABASE_URL` is set. Required in production (`SKILL_AUTH_REQUIRED=true`).

```sql
CREATE TABLE IF NOT EXISTS kv_store (
    namespace  TEXT        NOT NULL,
    key        TEXT        NOT NULL,
    data       JSONB       NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (namespace, key)
);
```

**Access patterns:**
- `db_get(namespace, key)` → JSONB data or None
- `db_set(namespace, key, value)` → upsert
- `db_append(namespace, key, items)` → append items to JSON array in `data`
- `db_list_kv(namespace)` → all (key, data) pairs in namespace

## 1.2 Filesystem Mode (Local Development)

Activated when `SKILL_DATABASE_URL` is not set.

```
data/kv/{namespace}/{sha256(key)}.json
```

Key is hashed to SHA-256 to produce a filesystem-safe filename (colons, slashes, etc. are invalid on Windows).

**Fallback:** Legacy paths used pre-hashing are also checked for backward compatibility.

## 1.3 Additional Storage (Non-KV)

Large or time-series data lives in flat files, not the KV store:

| Type | Path | Format |
|---|---|---|
| Raw recorded events | `data/sessions/{id}/events.jsonl` | JSONL (append-only) |
| Per-tab recording videos | `data/sessions/{id}/recording.webm` (tab_0), `recording-{tab_id}.webm` (others), `videos.json` (`{tab_id: {file, start_wall_ms}}`) | WebM + JSON map |
| Compiled skills | `data/skills/{id}/skill.json` | JSON (SkillPackage) |
| Skill screenshots | `data/sessions/{id}/screenshots/` | PNG |
| Step thumbnails | `data/skills/{id}/assets/` | PNG |
| Reviewer edit log | `data/skills/{id}/edits.jsonl` | JSONL (§3.10) |
| Human Review Copilot failure evidence (BUILD-26) | `{CONXA_DATA_DIR}/runs/{run_id}/_evidence/{evidence.json, failure.jpg, pre_step.jpg?}` — the Studio test sandbox's own data dir, not `data/` above. `evidence.json.failure_kind` is `decision_needed` \| `couldnt_confirm` \| `fault:<kind>` \| `bad_input` \| `tab_not_found` \| `ambiguous` \| `entity_not_found` \| `frame_not_found` \| `not_found` \| `verify_fail` \| `other`; `left_open_surface` is `{title, buttons, blocks}` or null; `action_may_have_taken_effect` drives the test card's "nothing was saved or sent" line | JSON + JPEG |
| Human Review Copilot observed overlays (BUILD-26 stage f) | `{CONXA_DATA_DIR}/runs/{run_id}/_evidence/overlays.jsonl` — written by `runtime/app/overlay_capture.js` on ANY run that intercepted a target, including one that recovered and passed (unlike `evidence.json` above, which is failure-only) | JSONL |
| App maps (Studio only) | `data/app_graphs/{workspace}/{host}/contrib/{skill_id}.json` (one per workflow per host) and `graph.json` (their fold) — see §3.4l | JSON |
| Published skill packs | `data/skill-packs/{co}/` | Directory tree |
| Blob store (planned) | External (BLOB_READ_WRITE_TOKEN) | Binary |

## 1.4 Runtime-Local Scheduler Store (PROD-5, local-only)

Schedules for the standalone runner (`docs/TRD.md` §4.8) live **only on the customer machine**
under `<CONXA_DATA_DIR>/scheduler/schedules/<sch_id>.json` — one file per schedule, atomic
tmp+rename writes. They are never synced to or read from the cloud.

```json
{
  "id": "sch_cc826311bf02",
  "version": 1,
  "name": "Weekday reports",
  "slug": "weekly-sales-report",
  "workspace_id": "acme",
  "cron": "0 6 * * 1-5",
  "enabled": true,
  "catchup_grace_minutes": 60,
  "inputs_enc": { "iv": "…", "tag": "…", "data": "…" },
  "created_at": "2026-08-26T06:00:00.000Z",
  "updated_at": "2026-08-26T06:00:00.000Z",
  "last_slot_fired": "2026-08-26T06:00:00.000Z",
  "next_run_at": "2026-08-27T06:00:00.000Z",
  "last_run": { "at": "…", "slot": "…", "status": "completed|failed|busy|skipped|error",
                "run_id": "r_…", "message": "first 300 chars of engine response" }
}
```

- `inputs_enc` is AES-256-GCM under a dedicated machine keychain entry
  (`conxa-session` service / `scheduler-v1` account) — same scheme as browser sessions.
  Plaintext input values never touch disk and never leave `list()`; the chat-facing
  `list_schedules` tool returns metadata with a `has_inputs` flag instead.
- `last_run.status` values: `completed` / `failed` (engine ran, skill failed) /
  `busy` (engine at concurrency cap — slot stays pending) / `skipped` (past catch-up grace) /
  `error` (scheduler↔engine plumbing failure).
- Related runtime-local files: `scheduler/state.json` (status snapshot for tray/CLI),
  `daemon.lock`, `commands/*.cmd`, daily logs, and `locks/<host>.lock` (cross-process platform
  mutex) — see TRD §4.8.
