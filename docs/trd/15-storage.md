# 15. Storage

## 15.1 KV Store

`conxa_core/db.py` is a dual-mode key-value store:

```
PostgreSQL (SKILL_DATABASE_URL set)          Filesystem (unset; dev / Build Studio)
  kv_store(namespace TEXT, key TEXT,           data/kv/{namespace}/{sha256(key)}.json
           data JSONB, created_at, updated_at)
  PRIMARY KEY (namespace, key)
```

With `SKILL_AUTH_REQUIRED=true` the app refuses to start without `SKILL_DATABASE_URL`; there's no filesystem fallback in production. `db.healthcheck()` backs `/readyz`.

Main namespaces (full map: `docs/Backend-Schema.md`):

| Namespace | Contents |
|---|---|
| `workflows`, `skill_pack_meta` | Workflow / SkillPack records by `workspace_id` |
| `agent_tokens` | one row per person and computer: the machine token's hash, install id, app version, last seen |
| `tracking_tokens` | `workspace_id` → `{token, company, version, workspace_id, owner_user_id, updated_at}` |
| `org_people`, `group_access` (each suffixed `__{ws}`), `org_settings`, `person_email_index` | roster, group permissions, company settings, one-email-one-role index (§17) |
| `skillpack_files__{ws}`, `skillpack_release_files__…`, `skillpack_versions__…`, `skillpack_known_skills`, `skillpack_known_groups`, `skillpack_channels` | published files, immutable release snapshots, version history, per-skill and per-group rows, the live version pointer |
| `component_versions`, `manifest` | per-component versions; the signed unified manifest |
| `tracking/{ws}` | `run_id` → event batches |
| `runtime_registrations` | fleet registry (§14.8) |
| `entitlement_usage`, `compile_reservations`, `entitlement_workflows` | usage per period, reservations, workflow-slot ledger |
| `workspace_ai` | Building AI and Running AI settings (key encrypted) |
| `audit/{workspace_id}` | Append-only audit trail, one document per month (§14.10) |
| `cashfree_sub_workspace` | billing mapping (carries `addon` for add-on subscriptions) |
| `rate_limits` | delta-sync rate limiting |
| `selector_cache` | DOM hash → selector candidates (GC loop in `main.py` lifespan, every 6 h + startup) |

## 15.2 File Storage

- Build Studio: see §2.3.
- Cloud disk (`data/skill-packs/`): a fast-path cache over KV, rehydrated on miss (§5.8).
- Runtime: see §4.5.
