# 12. Telemetry

## 12.1 Flow

```mermaid
sequenceDiagram
    participant RT as Runtime (tracker.js)
    participant Cloud as Conxa Cloud

    RT->>RT: createTracker(pack.tracking)
    RT->>Cloud: POST {tracking_url} (X-Tracking-Token)
    Note over RT,Cloud: wf_start flushed and awaited (≤ 2 s) before any browser opens
    Cloud->>Cloud: verify token; verify chain link on raw events; _cap_events
    Cloud->>Cloud: db_append("tracking/{ws}", run_id, batch)
    Cloud-->>RT: 202 Accepted
    Note over RT: failed POST → logs/telemetry-spill.jsonl, drained at next startup
```

The tracking token is baked into `pack.json` at publish (§5.4); end users never authenticate.

## 12.2 Events

Emitted by `runtime/app/tracker.js`. Illustrative, not exhaustive: `tracker.js` call sites are the source of truth.

| Code | When | Fields |
|---|---|---|
| `wf_start` | run begins | `ts`, `tot` |
| `step_ok` | step succeeds | `ts`, `si`, `tier` |
| `step_fail` | step fails | `ts`, `si`, `code` |
| `recovery_tier{N}` | recovery attempted | `ts`, `si`, `tier` |
| `tier_ok` | recovered/settled/scrolled success | `tier` (e.g. `tier1_compiled_settled`), `virtualScroll?` |
| `settle_retry` | settle fallback attempt (§9.3) | |
| `verify_result` | step with assertions verified | `si`, `ok`, `n`, `advFail` |
| `repair_event` | recovery success (§10.4) | step, tier, method, score/margin, `stable_hash`, drift hint |
| `drift_detected` / `env_mismatch` | pre-execution checks (§9.7) | |
| `for_each_done` | loop finished | `processed`, `failed` |
| `policy_block` | policy verdict fired (§12.5) | `code` (`outside_window`\|`denied_host`\|`host_unresolved`\|`policy_tz_unsupported`\|`policy_expired`), `pv`, `enf` |
| `wf_ok` | run succeeds | `ts`, `dur`, `tot`, `rec` |
| `wf_fail` | run fails | `ts`, `dur`, `fsi`, `fc` (includes policy codes) |

## 12.3 Batch Payload & Storage

```json
{ "rid": "run_id", "wfid": "workflow_id", "wfv": "workflow_version", "rv": "runtime_version",
  "uid": "user_id_hash", "wid": "workspace_id", "sv": 1,
  "seq": 0, "prev": "", "h": "hmac_sha256_hex",
  "evts": [{"e": "wf_start", "ts": 1717000000, "tot": 5}] }
```

- Stored in `kv_store` namespace `tracking/{ws}`, key `run_id`, appended via `db_append()`.
- Queried by Clerk-authenticated `tracking_routes.py`; `_batches_for_principal()` scopes by `workspace_id`.
- Full stored shape: `docs/Backend-Schema.md` §4.2.

## 12.4 Evidence Chain & Reconciliation (PROD-18)

- **Start record:** `server.js` flushes `wf_start` and awaits it (bounded 2 s) at the one seam every path crosses before opening a browser, so even a killed process leaves a start record.
- **Spill:** a failed POST appends to `{CONXA_DATA_DIR}/logs/telemetry-spill.jsonl` (`_spillAppend`; drop-**newest** past 200 lines, since the earliest evidence matters most) and drains at startup (`drainSpill` in `startupSync`). The in-memory ring (50 events, 2 s flush) drops oldest.
- **Chain:** `seq`/`prev`/`h`, where `h` is an HMAC-SHA256 keyed on the tracking token over the batch's canonical JSON, chained to the previous hash. The server verifies on **raw** events before `_cap_events` truncation (`tracking._verify_chain_link`). `_chain_state` per run: `verified`, `gap` (missing `seq`), `broken` (bad signature or link), `none` (runtime predates the chain; not treated as tampering).
- **Reconcile:** `GET /api/v1/tracking/{workspace_id}/reconcile` reports runs started, completed, abandoned, and in flight, plus chain gaps and breaks, reusing `_visible_run_records` (`docs/Backend-Schema.md` §5.7c).

What this proves and doesn't: `docs/Audit-and-Control.md` §1.

## 12.5 Governance Policy Gate (PROD-18)

An admin sets an Ed25519-signed policy (`PUT /api/v1/tracking/{workspace_id}/policy`, `docs/Backend-Schema.md` §4.2a) with per-skill execution windows and a host deny-list. It's signed with the manifest keypair (`app.api.manifest_signer`; rotation trade-off in `docs/Security.md` SG-19) and verified with `manifest_manager.js::verifyManifestSignature`. No new crypto or trust anchor.

`runtime/app/policy_gate.js` splits pure `evaluate()` from `loadPolicy()` (fetch/cache/verify). `server.js` calls it after resolving target hosts and before the host lock or any browser, so a refusal never touches the target app. Ships `enforce: false` (audit-only `policy_block` events); an admin flips `enforce: true`.

The one locally-enforceable control is `expires_at`: it's inside the signed document, so an expired policy refuses every skill in the workspace (`fc: "policy_expired"`) until it re-verifies. Other local bypasses (deleted cache plus blocked network) aren't preventable locally: "enforce locally, prove centrally" (`docs/Audit-and-Control.md` §3).

**Not built:** require-approval-before-step, a policy-authoring UI, and `require_receipt` enforcement.
