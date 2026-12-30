# 4. Tracking / Telemetry Schema

## 4.1 Telemetry Batch Payload (Runtime → Cloud)

> **Local record vs telemetry (RT-16/17, 2026-11-18).** What the runtime sends here is deliberately small: counts, tiers and outcomes, never a selector, page text or input value. The detail of a run stays on the customer's computer in `logs/recovery.log` (JSONL, scrubbed by `redact.scrubLine`, three older files kept): every line carries `run_id` and `step_key`; `resolve` lines hold the resolver's winning score and margin over the runner-up (or the tied candidates), `proof` lines hold the verdict, rung and each check's witness and answer. The tracker never reads that file, and `runtime/test/unit/test_recovery_log_local_record.js` fails if a `tracker.emit` call carries `checks`, `tied`, `signals` or `candidates`.

```json
{
  "rid": "run_abc123",      // run_id
  "wfid": "acme",           // workflow/company slug
  "wfv": "0.2.0",           // workflow version
  "rv": "1.0.0",            // runtime version
  "uid": "user_hash",       // anonymized user identifier
  "wid": "ws_xyz",          // workspace identifier
  "sv": 1,                  // schema version
  "evts": [                 // compact event list
    {"e": "wf_start", "ts": 1717000000, "tot": 5},
    {"e": "step_ok",  "ts": 1717000002, "si": 0, "tier": 1},
    {"e": "step_fail","ts": 1717000005, "si": 1, "code": "selector_timeout"},
    {"e": "recovery_tier2", "ts": 1717000006, "si": 1},
    {"e": "step_ok",  "ts": 1717000007, "si": 1, "tier": 2},
    {"e": "wf_ok",    "ts": 1717000020, "dur": 20000, "tot": 5, "rec": 1}
  ]
}
```

**Event codes:**

| Code | Meaning | Extra fields |
|---|---|---|
| `wf_start` | Workflow execution begins | `tot` (total steps), `trig` (`chat`, `manual`, `list`, `scheduled`) |
| `step_ok` | Step succeeded | `si` (step index), `tier` (1–4 wire code; 1–2 = Tier A, 3–4 = Tier B) |
| `step_fail` | Step failed | `si`, `code` (error code) |
| `recovery_tier{N}` | Recovery rung N attempted (legacy numbers; 1–2 = A, 3–4 = B) | `si` |
| `tier_ok` | A resolution/recovery tier succeeded | `si`, `tier`, `sel` |
| `step_ms` | A step finished (any outcome); how long it took in total | `si`, `ms` |
| `verify_fail` | Post-action VERIFY failed | `si`, `ch` (assertion channel) |
| `verify_result` | Full post-action assertion audit for a step that carries assertions, pass or fail, on every path that verifies (primary, settle re-verify, recovery, after a popup) | `si`, `ok` (overall pass/fail), `n` (assertion count), `advFail` (count of failed advisory/non-required assertions), `ct` (checks that passed only because they could not look: `cant_tell`) |
| `fresh_look` | A read-only re-open of the page in a separate tab to see whether an uploaded file's name is there (Proof of Done) | `si`, `a` (`yes` / `no` / `cant_tell`) |
| `proof_resumed` | A parked long wait was picked up for a re-check | `si` |
| `proof` | What a step proved (Proof of Done, `runtime/app/proof.js`), once per step that was judged | `si`, `rung` (highest proved: `performed`/`accepted`/`completed`/`result_exists`, or null), `v` (verdict: `proven`/`still_working`/`failed_nothing_happened`/`failed_may_have_happened`/`blocked`/`partly_done`/`couldnt_confirm`), `w` (witnesses that answered yes) |
| `completion` | Completion gate ran after a step that can start work (upload, submit, click…); `st` is `done`, `failed`, `timed_out`, `still_working`, `no_sign`, `cant_tell` or `handoff` | `si`, `mode` (`short`/`full`), `st`, `waited` (ms) |
| `repair_event` | A step was recovered — drift signal for the admin flywheel queue | `step_id`, `tier` (`L1`/`L2` inside Tier A, or agent for B), `method`, `score`, `margin`, `stable_hash_match`, `stable_hash`, `drift_hint`, `app_version_fingerprint` |

**`recovery.json` per-step field changes (2026-09).** Added: `recorded_context` — where the target sat on the page at recording time (`parent`, `siblings` capped at 8, `index_in_parent`, `form_context`), so the agent recovery tier can compare the live page against the recorded structure instead of only describing the present. Removed: `fallback.text_variants` and `selector_context.alternatives`, which fed the two Layer 2 guessing stages deleted from the runtime cascade — nothing reads them. `selector_context.primary`, `anchors` and `visual_ref` are unchanged, as is the execution step's unrelated `target.fallback_selectors` (a *primary resolution* input, despite the similar name). Added (2026-11-24, RECOV-2 phase 4): `recorded_context.ancestors` — up to 6 `{tag, id?, classes?, text?}` objects, nearest container first, from the recording's ancestor chain (`text` ≤ 60 chars, scrubbed; no `outer_html`; no `text` on a record-bound step); absent when the recording is gone or the step has no `source_event`. Added (2026-09-10, BUILD-25 stage e): `phase` — the compiler's second-opinion pass's `label_phase` finding (§3.9), present only on a step the pass labeled; read by `failure_response.js::phaseHintBlock` as a workflow-position prior for the agent tier.

**What a report may carry (2026-12-05).** `runtime/app/tracker.js::reportFields` sends only listed keys, and a text value only when it is a short code (no spaces, slashes or quotes). Typed values, page text, labels and addresses never leave the computer.

**Retired recovery signals (2026-09).** The fallback-selector walk and fuzzy-text match were removed from Layer 2 (see `docs/TRD.md` §11.1), so three values stop appearing on new runtimes: `rec_ok` with `sc: "text_variant"`, `repair_event` with `method: "fuzzy"` or `method: "fallback"`, and the `layer_recovered` recovery-log entry with `mode: "fuzzy"`. Nothing was renamed and no consumer breaks — the values simply go to zero. Historical rows keep them, so dashboards aggregating over past windows must still tolerate them. `recovery_tier{N}` and the `tier` field keep their 1–4 numbering; only the behavioural grouping changed.
| `drift_detected` | Pre-execution structural drift warning (advisory; emitted at run start, never blocks) | `total` (landmarks), `missing`, `drift_ratio` (older runtimes also sent `missing_intents` and `url`) |
| `settle_retry` | (EXEC-37) A step failed, the page had visibly not finished changing, and a settle-then-retry was attempted before the recovery cascade | `si`, `waited` (ms), `phase` (`"action"` \| `"verify"`), `ok` (whether the page actually reached a stable shape, independent of whether the retry itself passed) |
| `env_mismatch` | (EXEC-36) Pre-execution environment warning: the live browser's locale/timezone/viewport differs materially from the environment the skill was recorded in (advisory; emitted at run start, never blocks) | `fields` (which of `locale`/`timezone`/`viewport` differed), `locale_rec`, `locale_live`, `vw_rec`, `vw_live` (recorded/live viewport width), `tz_delta_min` |
| `dry_run_skip` | (PROD-3-DRYRUN) A destructive step resolved but was never dispatched — `dry_run: true` withheld the committing action | `si` |
| `for_each_start` | (EXEC-38) A for_each loop began — row enumeration finished | `si`, `total` (rows found), `cap` (effective max_iterations after clamping) |
| `for_each_row_fail` | (EXEC-38) One row's loop body failed | `si`, `row_index`, `continued` (whether `on_row_error: "continue"` let the loop proceed) |
| `for_each_done` | (EXEC-38) A for_each loop finished (success or a `stop`-mode failure that halted it) | `si`, `processed`, `failed`, `total` |
| `fork_observed` | (Outcome fork) The fork step looked at the page | `si`, `st` (`clean`, `unknown`, or the matched state id) |
| `fork_clean` | (Outcome fork) No popup appeared — the clean path | `si` |
| `fork_unknown` | (Outcome fork) A popup appeared that no state recognises | `si` |
| `fork_decided` | (Outcome fork) A policy, a person or an agent chose what to do | `si`, `st`, `mode` (`run` \| `stop` \| `handled_in_page`), `src` (`policy` \| `input` \| `human` \| `agent` \| `agent_gate` \| `late`), `late` (1 when the popup was caught on a step after the fork) |
| `fork_paused` | (Outcome fork) The step stopped to ask a person, or (`src: "agent"`, EXEC-49) to put an unrecorded popup to whoever started the run | `si`, `st`, `src` |
| `app_obs` | (App maps, phase 6) A decision popup this run could not place — an unrecognised fork popup, or one that blocked a click and was left alone. Scrubbed to its shape by `runtime/app/scrub.js` | `si`, `k` (1 if the shipped app map recognised it), `sc`. Since 2026-12-05 the popup's shape is not sent (LF-9) |
| `fork_answered` | (Outcome fork) A person's answer was accepted on resume | `si` |
| `park_created` | A run paused and parked its live page — Tier 3/4 agent recovery, an `agent_span`, or (EXEC-21) a `handover` step, all sharing one park primitive (`docs/TRD.md` §11.2/§12.3/§12.4) | `si`, `kind` (`"handover"` when a hand-over parked; omitted for the other two cases) |
| `park_resumed` | A parked run resumed execution on the same live page it paused on | `si` |
| `handover_resumed` | (EXEC-21) A parked hand-over's self-driven resume completed | `si` |
| `span_start` | (Engine v2 C4) An `agent_span` was reached and parked for the caller's agent | `si` |
| `span_action` | An agent's nominated action on a span was carried out (`ok` 1) or refused (`ok` 0) | `si`, `ok` |
| `span_done` | A span ended: its check held (`n` actions used) or it failed (`fc` the typed reason) | `si`, `n`, `fc` |
| `call_start` | A `call_workflow` step began running the called workflow's steps | `si`, `n` (steps in the called workflow) |
| `call_done` | The called workflow's steps all finished | `si` |
| `wf_ok` | Workflow completed successfully | `dur` (ms), `tot`, `rec` (recovered steps), `oc` (outcome: `done` or `done_please_check`; absent from a runtime that predates Proof of Done, which the cloud reads as `done`) |
| `wf_fail` | Workflow failed | `dur`, `fsi` (failed step index), `fc` (failure code; `couldnt_confirm` when a step that cannot be repeated ran but could not be confirmed), `oc` (`couldnt_confirm` only) |

**Scheduled-run identification (PROD-5):** runs fired by the standalone scheduler daemon pass
`_trigger: "scheduled"` to `execute_skill`; the value lands in the engine's LOCAL
`runtime.log` `execute_start` line (field `trigger: "scheduled"`) and on the in-memory exec
registry entry. The cloud telemetry batch schema above is unchanged — no new event code, no new
cloud field — so older clouds are unaffected and scheduled vs chat-driven attribution is
readable wherever runtime logs are readable.

**`repair_event` is ephemeral per-run telemetry** — it never mutates the signed local pack.
It aggregates into the admin drift-review queue at `GET /api/v1/tracking/{company}/drift`
(keyed by workflow/version/step). Detection is automatic and fleet-wide; a durable fix is always
an admin-reviewed, manually published re-sign — publishing is never automatic.

**`drift_detected`** is emitted by the runtime before step 0 when most of a pack's recorded
structural landmarks are no longer present on the live page (a redesign signal). It is advisory —
execution proceeds and per-step recovery still applies. `GET /api/v1/tracking/{company}/drift`
returns these separately under `pre_exec` (aggregated per workflow/version by `_pre_exec_drift_queue`),
alongside the per-step `repair_event` `queue`.

## 4.2 Stored Event Batch (Cloud)

After enrichment, stored in `kv_store` under `tracking/{company}` → `run_id`:

```json
{
  "run_id": "run_abc123",
  "company": "acme",
  "workflow_id": "acme",
  "workflow_ver": "0.2.0",
  "runtime_ver": "1.0.0",
  "uid": "user_hash",
  "wid": "ws_xyz",
  "workspace_id": "org_clerk123",
  "owner_user_id": "user_clerk456",
  "server_ts": 1717000025.3,
  "events": [...],
  "schema_v": 1,
  "chain": {"seq": 0, "prev": "", "h": "hmac_sha256_hex", "ok": true}
}
```

`chain` (PROD-18) is the per-batch evidence-chain link the runtime sends alongside the
batch (`runtime/app/tracker.js::_buildEnvelope` — top-level `seq`/`prev`/`h` on the POST
body, not nested under `chain`; the server moves it under `chain` when storing). `h` is an
HMAC-SHA256 over `{e: evts, p: prev, r: rid, s: seq}` (canonical JSON — same sorted-keys,
no-whitespace form the update manifest uses), keyed on the workspace's own tracking
token, verified server-side on the **raw, pre-truncation** events
(`app.services.tracking._verify_chain_link`) before `_cap_events` runs. `ok` is `true`/
`false` once verified, or `None`/absent for a batch from a runtime shipped before this
field existed — reported as chain state `"none"`, never as `"broken"`. `_run_summary`
folds every batch's `chain` into one per-run verdict (`app.services.tracking._chain_state`):
`"verified"` | `"gap"` (a `seq` is missing) | `"broken"` (a signature or link mismatch) |
`"none"` (pre-chain runtime).

## 4.2a Governance Policy Record

Stored in `kv_store` under `governance_policy` → `workspace_id`
(`app.services.tracking.write_governance_policy`/`read_governance_policy`):

```json
{
  "policy_version": 3,
  "workspace_id": "acme",
  "key_id": "conxa-manifest-1",
  "issued_at": 1717000000,
  "expires_at": 1717604800,
  "enforce": false,
  "require_receipt": false,
  "windows": [
    {"skills": ["payroll-*"], "tz": "Asia/Kolkata", "days": [1, 2, 3, 4, 5], "start": "09:00", "end": "17:00"}
  ],
  "denied_hosts": ["payroll-legacy.acme.com"],
  "signature": "base64_ed25519_signature"
}
```

Signed the same way the runtime update manifest is (`app.api.manifest_signer.sign_manifest`,
canonical JSON minus `signature`), with the same keypair (`CONXA_MANIFEST_SIGNING_KEY`) —
see `docs/Security.md` SG-19 for the single-key/no-rotation tradeoff this reuse accepts.
`policy_version` increments on every write; `expires_at` (default 7 days from issue) is the
one control genuinely enforceable on a machine the customer administers, since a customer
cannot forge a longer expiry without the private key — see `docs/Audit-and-Control.md` §3.
`windows[].skills` entries support a trailing `*` glob; an empty or absent list applies the
window to every skill. `require_receipt` is carried but **not yet enforced by the
runtime** — reserved for a future hardening pass. Fetched by the runtime via
`GET /api/v1/tracking/{workspace_id}/policy` (§5.7a) and cached at
`{CONXA_DATA_DIR}/policy/{workspace_id}.json`, re-verified against the signature on every
read since that cache lives on a customer-controlled disk.

## 4.3 Tracking Token Record

Stored in `kv_store` under `tracking_tokens` → `workspace_id`:

```json
{
  "token": "random_urlsafe_32_bytes",
  "company": "workspace_dir_slug_value",
  "version": "0.2.0",
  "workspace_id": "org_clerk123",
  "owner_user_id": "user_clerk456",
  "updated_at": 1717000000.0
}
```

**`GET /api/v1/tracking/companies`** returns one row per visible workspace:
`{"company": <telemetry storage slug>, "display_name": <human label>, "workspace_id", "run_count", "last_seen"}`.
`company` MUST stay the same slug telemetry was written under (`tracking/{slug}/...`,
`workspace_dir_slug(workspace_id)`) — every reader of a row (`_visible_run_records`,
and the frontend's `/dashboard/runs/{company}/...` and `/dashboard/workflows/{company}/...`
routes) looks the run data back up by it. Put the human-readable name only in
`display_name`; conflating the two here once meant a published workspace's run
records were unreachable under their display name and the dashboard showed no data.

## 4.4 Local Run Log And Failure Evidence (never sent to the cloud)

The engine writes one JSON line per event to its recovery log on the computer (`runtime/app/recovery_log.js`; every line goes through `redact.js`). Every line has `ts`. The two that describe a run step by step:

| Event | Fields |
|---|---|
| `step_decision` | `step_index`, `step_key`, `type`, `outcome`, `duration_ms`, `tab` (address without query or fragment), `path` (position inside a loop, option or called workflow), `sent_data` (only when true: the step sent data to the app) |
| `recovery_attempt` | `slug`, `step_index`, `stage`, `ok`, `duration_ms`, `blocked` (why recovery was held back, when it was) |

A failed test in the app also writes `evidence.json` (`failure_response.js`). It holds the failed step, the page state, the recovery trail and `steps_that_changed`: the earlier steps of this test that sent data, as `{step_index, step_key, path, type}`. The app uses it to say what a failed test already changed. It holds positions only, no value from the page.
