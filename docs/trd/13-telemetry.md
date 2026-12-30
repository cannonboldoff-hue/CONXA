# 13. Telemetry

## 13.1 Flow

```mermaid
sequenceDiagram
    participant RT as Runtime (tracker.js)
    participant Cloud as Conxa Cloud

    RT->>RT: createTracker(pack.tracking)
    RT->>Cloud: POST {tracking_url} (X-Tracking-Token)
    Note over RT,Cloud: wf_start flush fired at once, awaited (≤ 2 s) before any browser opens
    Cloud->>Cloud: verify token; verify chain link on raw events; _cap_events
    Cloud->>Cloud: db_append("tracking/{ws}", run_id, batch)
    Cloud-->>RT: 202 Accepted
    Note over RT: failed POST (not a 4xx) → logs/telemetry-spill.jsonl, drained at next startup
```

The tracking token is baked into `pack.json` at publish (§5.4); end users never authenticate. The runtime posts to the pack's `tracking_url`, which is `POST /api/v1/workflows/{generation}/{workspace}/tracking/events` (or the unversioned `POST /api/v1/tracking/{workspace}/events`). A pack with tracking off or no URL (the practice pack) sends nothing. With `SKILL_AUTH_REQUIRED` on, a company with no stored token is refused.

**Codes and counts only.** `tracker.js::reportFields` drops every field not in `REPORT_KEYS`, and every text value that is not a short code (`[A-Za-z0-9_.:-]`, at most 64). A typed value, page text, label or address never leaves the computer.

## 13.2 Events

Emitted through `runtime/app/tracker.js`. The main codes; the `emit()` call sites are the source of truth. Every event carries `ts`.

| Code | When | Fields |
|---|---|---|
| `wf_start` | run begins | `trig` (`chat`\|`manual`\|`list`\|`scheduled`) |
| `step_fail` | step fails | `si`, `fc` |
| `step_ms` | step timed | `si`, `ms` |
| `completion` / `proof` | completion gate and proof of done | `si`, status or verdict |
| `verify_result` | step with checks verified | `si`, `ok`, `n`, `advFail` |
| `tier_ok` | step passed on a retry, settle or local recovery | `si`, `tier` (e.g. `tier1_compiled_settled`), `virtualScroll?` |
| `settle_retry` | settle fallback attempt (§10.3) | `si`, `waited`, `phase`, `ok` |
| `rec_start` / `rec_ok` / `rec_skip` / `rec_halt` | recovery steps | `si`, `sc` or `why` |
| `tier_escalated` | handed to the model (Tier B) | `si`, `l` |
| `repair_event` | recovery success (§11.4) | `step_id`, `tier`, `method`, `score`, `margin`, `stable_hash`, `drift_hint` |
| `drift_detected` / `env_mismatch` | pre-execution checks (§10.7) | counts, field names |
| `for_each_done` | loop finished | `processed`, `failed`, `total` |
| `fork_*`, `park_*`, `handover_resumed`, `span_*`, `call_*`, `app_obs` | popups, pauses, agent spans, called workflows (§12) | codes |
| `policy_block` | policy verdict fired (§13.5) | `code` (`outside_window`\|`denied_host`\|`host_unresolved`\|`policy_tz_unsupported`), `pv`, `enf` |
| `wf_ok` | run succeeds | `dur`, `tot`, `rec`, `oc` |
| `wf_fail` | run fails | `dur`, `fsi`, `fc` (includes policy codes and `policy_expired`) |

## 13.3 Batch Payload & Storage

```json
{ "rid": "run_id", "wfid": "workflow_id", "wfv": "workflow_version", "rv": "runtime_version",
  "uid": "user_id_hash", "wid": "workspace_id", "sv": 1,
  "seq": 0, "prev": "", "h": "hmac_sha256_hex",
  "evts": [{"e": "wf_start", "ts": 1717000000, "tot": 5}] }
```

- Stored in `kv_store` namespace `tracking/{ws}`, key `run_id`, appended via `db_append()`.
- Queried by the admin through Clerk-authenticated `tracking_routes.py`; `_batches_for_principal()` scopes by `workspace_id`.
- The server caps events per batch and characters per field (`tracking._cap_events`).
- `wf_ok`/`wf_fail` (and a scheduled run's `wf_start`) become audit entries (`tracking_routes._audit_runs`, §14.10).
- Full stored shape: `docs/Backend-Schema.md` §4.2.

## 13.4 Evidence Chain & Reconciliation

- **Start record:** `server.js` fires the `wf_start` flush and awaits it (bounded 2 s) before opening a browser, so even a killed process leaves a start record.
- **Spill:** a failed POST (network error or 5xx; a 4xx would never succeed, so it is dropped) appends to `{CONXA_DATA_DIR}/logs/telemetry-spill.jsonl` (`_spillAppend`; drop-**newest** past 200 lines, since the earliest evidence matters most) and drains at startup (`drainSpill` in `startupSync`). The in-memory ring (50 events, 2 s flush) drops oldest.
- **Chain:** `seq`/`prev`/`h`, where `h` is an HMAC-SHA256 keyed on the tracking token over the batch's canonical JSON, chained to the previous hash. The server verifies on **raw** events before `_cap_events` truncation (`tracking._verify_chain_link`). `_chain_state` per run: `verified`, `gap` (missing `seq`), `broken` (bad signature or link), `none` (no `seq` at all; not treated as tampering).
- **Reconcile:** `GET /api/v1/tracking/{workspace_id}/reconcile` (admin, `ops_tier` full) reports runs started, completed, abandoned, and in flight, plus chain gaps and breaks, reusing `_visible_run_records` (`docs/Backend-Schema.md` §5.7c).

What this proves and doesn't: `docs/Audit-and-Control.md` §1.

## 13.5 Governance Policy Gate

An admin sets an Ed25519-signed policy (`PUT /api/v1/tracking/{workspace_id}/policy`, `ops_tier` full, `docs/Backend-Schema.md` §4.2a) with per-skill execution windows and a host deny-list. The runtime fetches it with the tracking token (`GET` on the same path) and caches it, refreshing after an hour. It's signed with the manifest keypair (`app.api.manifest_signer`; rotation trade-off in `docs/Security.md` SG-19) and verified with `manifest_manager.js::verifyManifestSignature`. No new crypto or trust anchor.

`runtime/app/policy_gate.js` splits pure `evaluate()` from `loadPolicy()` (fetch/cache/verify). `server.js` calls it after resolving target hosts and before the host lock or any browser, so a refusal never touches the target app. Ships `enforce: false` (audit-only `policy_block` events); an admin flips `enforce: true`. A resumed (parked) run is not checked again.

The one locally-enforceable control is `expires_at`: it's inside the signed document (7 days by default, `ttl_s`), so an expired policy refuses every skill in the workspace (`fc: "policy_expired"`) until it re-verifies. Other local bypasses (deleted cache plus blocked network) aren't preventable locally: "enforce locally, prove centrally" (`docs/Audit-and-Control.md` §3).

**Not built:** require-approval-before-step, a policy-authoring UI, and `require_receipt` enforcement.
