# 14. AI Router, Entitlements and Running Work

**Location:** `packages/conxa-core/conxa_core/llm/router.py`, `app/api/llm_proxy_routes.py`, `app/services/entitlements.py`. Provider setup: `conxa-cloud/backend/ROUTER_SETUP.md`. Cost model: `docs/cost_model.md`.

## 14.1 Provider Pool

A flat pool of `PoolEntry(provider, endpoint, api_key, model, fallback_model, pool, auth_style)`: one multimodal model per entry, for text and screenshots alike (owner). Multiple keys per provider expand to multiple entries. `pool` ∈ `standard|enterprise`. `auth_style` is `bearer` for everything except a company's own key (`api_key_header`).

No provider or model is named in code. Each pool's address, keys, model and fallback model come from the backend env (§14.2); both default to OpenRouter.

**Screenshot calls: one constant.** `conxa_core.llm.client.VISION_TASKS` is the single set; the router imports it as `_VISION_TASK_NAMES`. Studio's `call_llm` uses `carries_images` to pick `/proxy/vision` vs `/proxy/text`, and the cloud fixes `for_vision` from the URL hit. The router consults the set only when `for_vision is None` (the direct company-AI path). Copilot tasks go by payload instead (§8.1); `execute_chat` always takes the vision path. The path decides cooldown and size limit, never the model.

## 14.2 The Two Pools

`standard` (every plan but Enterprise) and `enterprise` each have one block: `LLM_{POOL}_PROVIDER`, `_ENDPOINT`, `_API_KEYS`, `_MULTIMODAL_MODEL`, `LLM_{POOL}_MULTIMODAL_FALLBACK_MODEL`. One multimodal model serves text and screenshot calls. Video analysis has one shared TwelveLabs model: `LLM_VIDEO_API_KEY`, `LLM_VIDEO_ENDPOINT`, `LLM_VIDEO_MODEL`, `LLM_VIDEO_FALLBACK_MODEL` (old `SKILL_TWELVELABS_*` names still read). `Settings._tier_provider_configs()` builds the entries. A pool missing its address, provider, model or keys contributes nothing. A separate decision model (`LLM_DECISIONS_*`, `LLM_ENTERPRISE_DECISIONS_MODEL` / `_API_KEY`) serves `POST /api/v1/llm/proxy/decide`; with no key it answers `501 decide_unavailable`.

- `_meter_and_call` passes the workspace's `compile_pool` (`entitlements.compile_pool_for`) as `pool`; `_next_available_entry` filters on it.
- **Fallback model:** from `attempt > 0`, `_call_provider` uses the entry's fallback model on the same key. It's attempt-indexed (a `ponytail:` cut: multi-key tiers may reach a fresh key's fallback first).
- **Missing pool:** falls back to any pool (logged via `_debug_log`) rather than failing a paying compile over misconfiguration. So Enterprise falls back to `standard` until its own keys are set.

## 14.3 Router Behavior

- **Two cooldowns:** `cooled_until_text` / `cooled_until_vision` (calls without and with screenshots) are separate, so a text-timeout storm doesn't bench screenshot calls.
- **Failure classes** (`_call_provider`):

| Failure | Handling |
|---|---|
| `429` | `Retry-After`, else 30 s |
| timeout / connection | per-entry exponential backoff (`consecutive_transient_failures`): 5 → 15 → 45 s, cap 60; resets on success |
| provider `5xx` / malformed JSON | 10 s |
| deterministic `400`/`413`/`422` | `_DeterministicRejection`: fail immediately, no cooldown, no cross-provider retry |
| reasoning-only empty stream | `_DeterministicRejection` → `llm_reasoning_only_no_content` (§8.1) |
| `401`/`403` | quarantined 300 s (`quarantined_until`), never removed from the pool |

- **Whole-request budget:** `llm_router_total_budget_secs` (75 s, under Render's ~100 s edge timeout). One deadline; every attempt's timeout is clamped to what's left.
- **Cooled pool:** if every matching entry is cooled (not merely absent), sleep once up to `wait_ceiling_secs` (20 s) for the soonest one, respecting `pool` and `for_vision`. No matching entry at all → fail fast.
- **Selection:** LRU cursor guarded by `_lru_lock` (without it concurrent requests under FastAPI's thread pool hit the same entry). `max_retries = max(config, len(pool))`.
- **`call_entry_directly`:** company AI only (called from the computer); no pool rotation, cooldown, or quarantine, at most 2 attempts. No streaming (returns one chunk).
- **Streams:** a stream that fails after part of the reply was sent is not retried.
- **Errors:** `error_detail` collects one line per failed attempt (e.g. `HTTPError 429 rate_limited (cooled 2s): …`). A 502 returns `{"message": "llm_all_providers_failed", "error_detail": [≤ 8]}`, which Studio's client unpacks so compile warnings name the real failure.

## 14.4 Build Studio → Cloud Proxy

`services/llm_proxy_client.py` → `POST /api/v1/llm/proxy/{text,vision}[/stream]`:
- headers: `Authorization: Bearer <Clerk token>`, `X-Conxa-Client: build-studio`, `X-Conxa-Machine` (§14.6, omitted if unreadable);
- body `usage_class`: `compile` (default), `ai_credits` (canonical; `human_edit` is a permanent legacy alias) or `running_ai` (the Running AI: chat and list reading, tasks `run_chat` / `chat_title` / `run_list_match` / `run_list_readings` / `run_files_read` only; for the desktop app's token the other classes refuse those tasks, and `running_ai` refuses all others: `400 invalid_usage_class`);
- `CloudUnreachable`, `QuotaExceeded`, and entitlement errors propagate to the compiler as `compile_error` events.

**Reliability:**
- **Admission:** `llm_proxy_max_concurrent_per_workspace` (4) caps in-flight proxy calls per workspace; excess gets `429 workspace_concurrency_limit` with `Retry-After`, so one tenant's burst can't drain the shared pool.
- **Limits:** `compile` calls stop at `429 quota_exceeded` (`compile_token_backstop`). Other classes also obey the admin's own per-person and per-channel AI limits (`402 ai_user_limit_exceeded` / `ai_channel_limit_exceeded`); compiling is exempt.
- **Client retry:** 502/503/504 or that 429 retry twice (1 s, 4 s + jitter, honoring `Retry-After`), then raise `ProxyUnavailable` (a `CloudUnreachable`). `None` means only a genuinely empty answer. Primary-path callers let it abort; optional callers degrade.
- **Vision body limit:** `llm_vision_proxy_max_bytes` (8 MiB).
- **Compile-credit refund:** `POST /api/v1/usage/compile/refund` (`refund_compile_credit`) returns a committed credit on infra-class aborts (`CloudUnreachable` / `ProxyUnavailable`) and when the build stops on a secret start address (`SecretStartAddress`). Never for quota or entitlement errors; other content failures are not refunded.

## 14.5 Entitlements & Meters

Defined in `PLAN_LIMITS` (`entitlements.py`), exposed at `GET /api/v1/entitlements/current`.

**Production shortcut (owner):** while nothing is charged, `normalize_plan` returns Business (`pro`) for every workspace in the prod environment except `enterprise` and `development`, so the trial and the lower plans below do not apply there. Remove when charging starts.

**Meters:** `computers`, `compile_credits` ("builds"), `human_edit_tokens` (shown as "AI credits", dual-emitted as `ai_usage_credits`, §3.3) and `running_ai_tokens` (a line item inside the same pool, no limit of its own, §14.7). There are no seats.

**Plans.** The keys are older than the names a company sees. Prices: `docs/cost_model.md` §2.

| Key | Name | Computers | Builds / month | AI credits / month | Own AI |
|---|---|---|---|---|---|
| `free` | Trial, 14 days | 5 | 15 | 2M | no |
| `starter` | Office | 15 | 50 | 5M | no |
| `company` | Company | 50 | 200 | 25M | no |
| `pro` | Business | 150 | 500 | 75M | yes |
| `enterprise` | Enterprise | 500 | 1,000 | 150M | yes |
| `development` | (local) | no limit | no limit | no limit | yes |

Computers per plan come from `SKILL_PLAN_COMPUTERS`. Runs and video are never limited. Any number can be raised for one company with `entitlement_overrides` (`POST /entitlements/admin/billing`).

**Capabilities:** `ops_tier` (`full` on every plan today), `compile_pool`, `own_ai`, `data_privacy` (Business and Enterprise, or the add-on; nothing reads it yet), `blur_all_typed_values` (off unless overridden; read by the understanding step) and `vision_fallback_on_exhaustion` (off unless overridden; served but nothing reads it). `compile_token_backstop` only bounds runaway use.

Legacy `basic` and `team` normalize to `starter`; an expired plan, or a cancelled one past its period end, to `free`. **Usage period:** `billing:<period end, epoch seconds>` for subscribed workspaces (resets at the payment date; annual billing is cut into monthly windows), else the UTC calendar month.

**Compile flow** (first compile and recompile alike): `reserve` (blocks on quota or an ended trial) → `commit` before the first LLM-bearing stage → `release` if failing before commit (after commit the credit is spent, except refunds above). Compile LLM calls use `usage_class="compile"`.

**Human Edit pool** is spent only by editor-triggered LLM paths: `handlers/workflow_editor.py`, the Copilot, and the sandbox `agent_span` / `popup_choice` answerers. Deterministic editor actions work when it's exhausted. The proxy checks the trial on every call.

**Workflow-slot ledger:** `record_published_workflow` writes one never-resetting entry per `(workspace_id, workflow_id)` to `entitlement_workflows` on first publish. `_reconcile_workflow_locks` (on every `/entitlements/current` read and every publish; exposed as `workflow_lock`) keeps the most recent `compile_credits`-many workflows active and locks the rest oldest-first. `ensure_workflow_publishable`: republishing an active workflow is fine, a locked one gets 402 `workflow_locked`, a new one at the cap gets 402 `workflow_limit_exceeded`. Company-side only; delta sync is never gated.

**Trial:** `trial_started_at` is stamped on first sight (`saas.ensure_principal`, backstop in `billing_for`). `ensure_trial_active` returns 402 `trial_expired` at the LLM proxy, compile reserve and publish. Sync and telemetry are never refused, but the answer to a sync carries `plan.active`, and the engine stops runs once the plan is off (§17.2).

**Add-ons:** monthly subscriptions (§3.5, `ADDON_TIERS` + `PRIVACY_ADDON` in `entitlements.py`); `active_addons`/`_limits_from_billing` add bundle limits on paid plans only. Existing `credit_wallet` balances are still drawn after the monthly allowance.

**Stable error codes:** `compile_credit_limit_exceeded`, `ai_credits_exceeded`, `human_edit_pool_exceeded`, `computer_limit`, `trial_expired`, `plan_required`, `ai_user_limit_exceeded`, `ai_channel_limit_exceeded`, `run_not_permitted`, `ops_tier_required`, `workflow_locked`, `workflow_limit_exceeded`, `entitlements_unavailable`, `invalid_usage_class`.

## 14.6 Computer Limit and Machine Id

The plan limits computers, and the limit is checked in one place: `POST /computer-sign-in` (§17.2). Building and AI calls are not refused by it.

The app also sends `X-Conxa-Machine`, a SHA-256 of the Windows `MachineGuid` or the Mac hardware id (`services/machine_id.py`). Only the hash leaves the computer. The cloud stores it with a computer sign-in and with the legal acceptance; signing in on the same machine under a new `install_id` replaces the old row instead of using a second place.

## 14.7 Running AI usage

A person who may run workflows (`services/access.py::may_run`) may use the Running AI; there is no per-person seat.

The Running AI (chat in My workflows, reading a spreadsheet's columns) is billed as `usage_class=running_ai`. It draws on the **same shared AI credits pool** as building (`_combined_pool_used`), is reported as its own meter line (`running_ai_tokens`), and a full pool answers `402 ai_credits_exceeded`. Metering for a workspace without a signed-in builder uses `record_running_ai_usage(workspace_id, …)` (read-only `billing_for_workspace`, same lock key as building). A workspace on its own AI never reaches this path (§14.9, `409 company_ai_required`).

## 14.8 Runtime Fleet Registry

Installed runtimes register for visibility, security and support only. No limit is ever applied here.

- `server.js::_phonehome()` posts `install_id`, `platform`, `runtime_version`, served workspace ids, `hostname`, `username` (the local OS account, the only "who" available), `os_release`, `os_arch`, and `capabilities` (`max_recovery_tier`, `update_channel`) to `POST /api/v1/telemetry/runtime-start`, plus `skill_versions` and `sync_errors` (§5.5). Optional fields are sticky.
- `GET /api/v1/telemetry/runtimes` (`api/skillpack_update_routes.py`): workspace-scoped with no admin check, `limit`/`offset` (1–500), with `stale_count`/`version_distribution` over the full filtered set (in-process slice, fine to ~10k rows). Stale after 30 days.
- `POST /api/v1/telemetry/runtimes/revoke` (admin): a label only; never affects sync, phone-home, or execution. No un-revoke; a reinstall gets a fresh `install_id`.
- UI: the Fleet page (`conxa-cloud/frontend/src/FleetPage.tsx`, `/fleet`) Computers tab does not read this registry; it uses `GET /api/v1/computers` (`services/fleet.computer_rows`: computer sign-ins joined with these registrations; online, stale or signed out, with a sign-out button). No page calls the two routes above. Contract: `docs/Backend-Schema.md` §5.9a.

## 14.9 Building AI and Running AI

Two workspace settings, written only by the dashboard admin. Each is `conxa` (our proxy) or `company`: any
OpenAI-compatible address, which covers provider keys, a company gateway, Azure and a company model server. Saving
`company` needs the `own_ai` capability (Business or Enterprise), else `403 plan_required`.

- **Storage and routes** (`services/ai_settings.py`, `api/ai_settings_routes.py`): KV `workspace_ai`. `GET /api/v1/workspace/ai`
  (admin, never the key, only `has_key`), `PUT /api/v1/workspace/ai/{building|running}`, `GET /api/v1/workspace/ai/computer`
  (desktop app only; the key readable; `building` only to a Builder, `running` to any active person; revoked is 401).
  Keys are AES-256-GCM under `SKILL_BYOK_ENCRYPTION_KEY`; a saved key is kept only while the address is unchanged. Every
  change is an audit event.
- **Direct mode.** The computer calls the company address itself (`services/company_ai.py`, through
  `conxa_core.llm.router.call_entry_directly`); the cloud never sees the payload. The setting is re-read at most every 60 s
  and the key stays in memory.
- **No quiet fallback.** If the setting cannot be read, nothing is sent. If the company AI fails, the job fails. The cloud
  proxy answers `409 company_ai_required` for that job (text, vision, stream, decide), so no client bug can fall back. The
  decision model is not used.
- **Video.** A company Building AI has `video`: `skip` (default; no recording video is uploaded and Conxa works from the
  recorded steps) or `conxa` (the admin lets Conxa's video service watch). `/video/analyze` refuses otherwise.
- **Test this model** (app, Settings): `company_ai.probe` asks for text, JSON, a screenshot answer and a tool call.
  It runs on the computer, so it reaches private addresses and the cloud never fetches an admin-typed address.
- **Company gateway** (`services/ai_gateway.py`). `auth: "conxa_ticket"` keeps and sends no provider key.
  A computer asks `POST /api/v1/workspace/ai/gateway-ticket {job}` (desktop app only; building for a Builder, running for
  anyone who may run) and sends the answer as the bearer. The ticket is `cxg1.<payload>.<HMAC-SHA256>` (key derived from
  `SKILL_BYOK_ENCRYPTION_KEY`), good for 15 minutes. The company's gateway checks it with `POST /api/v1/ai-gateway/verify`
  (open path: the signed ticket is the proof) and gets `{active, workspace_id, email, job, role}`; a revoked person or a
  workspace that moved back to a raw key is refused there at once. The dashboard offers the gateway first and warns on a key.
- **Test this model** also checks an exact reply shape (`json_schema`). The result is kept on the computer
  (`<home>/ai_capabilities.json`) for that address and model only. Chat asks for its exact reply shape
  (`run_chat.SCHEMA`) only from a model that passed; anything else gets plain JSON, and `run_chat.read` still checks every field.
- **Chat menu** (`conxa_compile/running/run_chat.py`): `list`, `status`, `run`, `run_many` (2 to 5 runs in the order said, each checked like a single run; one entry is just a run), `schedule`, `help`. `run_chat.sequence` finds every named step of a "then" line in code, so a weak model that kept only the first is not trusted (BUG-46). Running them is the renderer's `store/runQueue.ts`: one at a time, stop and ask on a failure, a press for a run that cannot be undone, never started by Auto approve.
- **Chat on each computer: no longer used by chat** (chat is always read on the computer now, §14.12; the setting still stops attached files from being read when its fallback is `none`) (`services/local_ai.py`, the Running AI setting's `chat_local` + `chat_fallback`). On a computer
  with 11.5 GiB or more, a pinned llama.cpp server (release `b13019`) and a pinned model file are downloaded once into
  `<home>/local_ai/`, each checked against its pinned sha256 (a mismatch is deleted, never run). The server listens on
  127.0.0.1 only, starts on the first question and stops after 5 idle minutes. A computer that cannot run it uses the Running
  AI above (`chat_fallback: running_ai`, the default) or has no chat (`none`); the person is told why. Pick the model with
  `scripts/local_model_bakeoff.py`, then pin it in `MODEL`.
- **Which AI did it.** The app reports `POST /api/v1/audit/ai-jobs {job, source: conxa|company|gateway|local, model, calls,
  workflow_id}` (names and counts only; calls of one job within 30 s become one line). The audit trail shows them as `ai_job`.
- **Alerts and consent:** `GET/PUT /api/v1/workspace/ai/alerts` (admin), see §14.11 and §14.14b.
- **Not built:** per-job override beyond video.

## 14.10 Audit trail

One trail per workspace in KV `audit/{workspace_id}`, a month per document (`saas.record_audit`). It is only appended to:
no route or function edits, trims or deletes an entry, and one workspace cannot push out another's.

- **Runs.** Tracking ingest adds `run_ok` / `run_failed` for each `wf_ok` / `wf_fail` event (`couldnt_confirm` counts as
  failed), and `run_started` for a scheduled run: person and computer from that install id's sign-in, workflow, version,
  step number, failure code, duration. The app also sends run lines (`POST /api/v1/events`); one end line per `run_id`.
  Never a typed value or page text (the report carries none, §13).
- **Trust.** A run entry is only as honest as the computer that sent it, and a computer that is off or blocked sends late
  or never. The person is whoever last signed in on that install.
- **Reading** (`GET /api/v1/audit-events`, admin, plan-gated): filters by person, workflow, outcome, dates and month, at
  most 500. It reads a month at a time, newest first, and returns `older_month`.

## 14.11 Asking during a run

- **Watched** (started by a person in the app): `execute_skill` is called with `watch` and `answer_popups`. A fork pause's
  `_meta["conxa/fork"]` is shown as a question with the offered choices; the answer goes back as
  `resume_from` + `review_results`. The app's engine holds the page for 15 minutes (`CONXA_RECOVERY_PARK_TTL_MS`; the engine's own default is 3). A choice that
  changes or removes data is marked and is only ever the person's click. History records the run once it ends.
- **Unwatched** (scheduled): a popup question stops the run (a lost sign-in can instead wait, §12.4), and `desktop_notify.js` shows a notification naming only the workflow
  (Windows balloon, macOS `osascript`; words passed as data, never built into a script). Email alerts are below; no chat alerts.
- **A live count in a link's name.** `resolution.js::sameLinkOtherCount` treats a link as the recorded
  one when its unique recorded address alone found it, its visible words are unchanged and hold no number, and the name
  differs only in a number, a word of its own, after those words. Never for a step that cannot be undone, a button, or another signal.
- **Ask below 90.** What differs from the recording acts only at `choice.js::ACT_AT_SCORE` (0.90); below it a
  watched run asks and every other run stops. One predicate, `run.js::mayAskPerson`: a run a person started and watches
  (`answerPopups`, not scheduled), outside a loop, an option body and a dry run, never at a step that cannot be undone, and once per
  step. A step *before* an irreversible one may ask; the irreversible step itself never asks and never guesses (owner).
  *Option question* ("Which one did you mean?", `askWhichOption`): a near match under 0.90 or a tie of 2-3, closest first.
  *Element question* ("Is this the right one?", `askWhichElement`): a single element with another name (`nameDoubt`), a rename
  heal or an a11y re-find with another name (`cascade.js` hands `step._doubt` back), or 2-3 look-alikes with different names
  (`chosenName` in `resolver.js::resolve` takes the one the person named). Buttons are the candidates plus "None of these, stop
  the run" (`fork.STOP_CHOICE`, saves nothing). The answer binds `__pick_choice_<i>` / `__element_choice_<i>` and is saved with
  `pick_memory` (elements under `<step>@element`); a saved answer applies in every run, says so in the result, and an exact match
  on the page beats it. An unwatched stop says "Step 6 uses \"Save\". The page now shows \"Save changes\" instead, so nothing was
  clicked." with failure kind `element_changed` (cloud kind `element_moved`). A changed element is never parked for an agent
  round. List rows (`ask=False`) and the nightly scoreboard (`attended=False`) do not count as watched, and a list stops at a
  row that needs a choice. Same-name twins and no-name elements never ask.
- **Not built:** asking on a failed step (LF-6); "Let an AI fix it" on a failed run (§14.14a); "Record again" from a
  failed run.

**Ties, saved picks, unanswered questions and alerts.**
- *Tie on an option.* `choice.js::tiedLabels` returns the labels when a pick fits 2–3 options at the same rung (all different, none
  empty). A watched run (`answerPopups`) parks like a popup question (`info.pickTie`); the answer is bound as `__pick_choice_<i>` and
  the pick is made again with exactly that label. An unwatched run, a loop, a dry run, or a pick with an irreversible step later in
  the plan (`markPick`, now counting steps after the enclosing loops, options and called workflows) stops with kind `ambiguous`.
- *Saved picks.* `pick_memory.js` keeps `<data>/picks/<workspace>/<workflow>.json`: step key + the asked words, normalised, to
  the label chosen (at most 200). Used first on later runs if the label is still offered; the result says "as you chose last time".
- *Unanswered.* The app writes a "waiting" history line when a run asks; an answer replaces it; after the 15-minute wait it reads as
  `unanswered` (`computer_runtime.waiting_history`). Cloud failure kinds `ambiguous` (`pick_ambiguous`) and `unanswered`
  (`question_unanswered`).
- *Email alerts.* A failed scheduled run reports `trig: "sched"` on `wf_fail`; `tracking_routes._audit_runs` calls
  `services/mailer.py` to email the signed-in person through Resend: one per workflow per hour, workspace switch
  `scheduled_stop_email` (default on), only the workflow name and a plain reason. Without a
  Resend key or a verified sending domain it reaches no one outside the account owner.
- *Saved popup answers (owner).* A popup nobody recorded may now also hold one to three named text boxes
  (`fork.isAskablePopup`; never a password box, a dropdown or anything else to fill). The person picks a button and types
  into the boxes. A person's answer (never a model's) is kept as `{signature, choice, fills}` in
  `<data>/popups/<workspace>/<workflow>.json` (`popup_memory.js`, at most 50). Every later run, scheduled ones too, answers
  that popup before each step, and when a step fails on it answers it and does the step again once. "Same popup" means the
  same title, text, buttons, boxes and numbers, word for word (`signature.exact`, a SHA-256 of the whole text and of every box and what it holds, whether or not
  the site marked the popup, never a password; owner). An answer
  without that fingerprint, or given in another released version of the workflow, is never reused: the popup is asked again.
  A popup inside a frame has no fingerprint, so it is asked about each time. The person also says how often: `once` (not
  kept), `sometimes` (answer it when it shows) or `always` (wait up to 4 s for it before that `step_key`, then go on). Never repeated (`fork.mayReplay`): a popup with
  a button that can't be undone, a choice that changes or removes data, or any choice but a plain "close" on a popup whose
  words talk about deleting or paying. After a watched run asks about a popup that made a step fail, the step is done again
  and then checked; a popup left behind by a step that had passed is only re-checked; a step that can't be undone is never
  asked about. A test writes the answer into the workflow (`popup_answers`, carried in the skill's `manifest.json`). A
  real run that got past the popup sends the answer to the cloud by itself (`POST /workflows/{gen}/popup-answers`, anyone
  who may run the workflow). The cloud re-checks `may_replay`, copies the live version (or the one already waiting), adds
  only that answer to `manifest.json`, and files it as the next version number, waiting. The admin releases or rejects
  it on the website, and can roll it back like any version. On reject or rollback the cloud lists the answers that went
  (`forget_popup_answers`) and sends them in the sync delta as `forget_popups`; each computer deletes its matching local copy
  once per listed id (`popup_memory.js::drop`), so a person who answers that popup again later is remembered and sent again.
- **Skipping a step that is not there (owner).** A `click` that finds nothing (`resolveMiss`), did not act, is
  not `destructive`, is not in a loop or dry run, and whose next step's element is on the same tab: a watched run asks
  "Skip it and go on" / "Stop the run" (`run.js::missingStepSkipped`). A person's yes is kept as `{step_key, name}`
  (`step_skip_memory.js`, plus the manifest's `skippable_steps`); later runs, scheduled ones too, skip it with a warning
  under the same conditions. Without a remembered yes, an unwatched run fails as before. The app sends the yes with
  `POST /workflows/{gen}/skippable-steps`; it waits for the admin like a popup answer, and a reject or rollback reaches
  computers as `forget_skips`. The question about an element whose name changed offers the same skip under the same
  conditions, for that run only (`fork.js::SKIP_CHOICE`).
- **Once, sometimes, every time (owner).** Every step has one of three choices; "every time" is the default and
  is not asked. *Building:* a recorded popup, or a click the model is unsure happens every time
  (`semantic.maybe_not_every_time`, which only raises a question), asks. "Just once" drops the step, "Sometimes" makes a popup
  step a `try_dismiss` with a short look, "Every time" keeps the click with `may_be_missing: true`
  (a recorded close is packaged as a `try_dismiss` that waits 4 s, so it too closes only its own popup). `may_be_missing` is refused
  on a step that cannot be undone (`patch_gate.py`). At run time such a step is skipped only when the next step's element is
  there (`missingStepSkipped`), so a missing step never gives a silently wrong result.
- **Done by hand, then remembered (owner).** When a popup is not one the run can ask about, or an ordinary step's
  element is not on the page, a watched run hands the page over. A popup the site did not mark as a dialog is read from what covers
  the page (`dismiss_patterns.js::popupInTheWay`) and remembered the same way (`run.js::readPopup`). A box (`fill`, `type`) that
  did not keep its words is looked at for a popup too, and filled again after the hand-over. `handover_recorder.js` listens with the recorder's own page
  script (path in `CONXA_RECORDER_BRIDGE`, written by `conxa_compile/learned_steps.py::write_bridge`), so events carry the
  same descriptors and frame facts as a recording; script events are dropped. Nothing is kept when a password, a code or
  a card detail was typed (by the box: `autocomplete` one-time-code or `cc-*`, or its name; by the value: three or more
  digits and nothing else, one word mixing letters and digits, twelve digits), a tab opened, a download began, or more than
  200 events were seen; the person is told when nothing could be kept. What was done is settled at Done: a press after it
  spoils the recording, and whether something was sent is read when the person answers, at least 2.5 s after the last press. After Done the bar asks how often,
  and, when the page sent something or the step may not be possible to undo, once more before it is repeated. The app then
  builds the steps with `RecordingSession`, `run_pipeline` and `compile_skill_package` with no model
  (`conxa_compile/learned_steps.py`), keeps them in `<data>/learned/<workspace>/<workflow>.json` and deletes the raw events.
  A step that cannot be undone is never handed over this way and never replaced. A learned step that sends something runs at
  most once per run (its id travels in `inputs.__by_hand` over every pause), and never in a loop, dry run or called run. After anything was done by hand, or done again from
  memory, a run that needs a new sign-in is never started over (`__by_hand`), because it could be done twice. If the person pressed the step's own
  button too, by name, during the hand-over, the step is not done again and nothing is kept. Studio tests do not learn.
  *What leaves the computer:* only `conxa_core/learned_steps.py::shareable`: plain presses on buttons, with the button's
  own words and role or test id signals. Headings, rows, nearby words, addresses, checks and intents are stripped. An entry
  stays local when text was typed, a pressed item is a link or a row, is in a frame or a web component, or has numbers in its
  name, the popup's title or buttons hold numbers, or it replaces a step and may not be undone. The cloud refuses an entry `shareable` would change. Limits: a run that has just
  learned steps uses them from the next run on, and a recording left behind by a closed app is
  turned into steps before the next run (`computer_runtime.keep_leftovers`).
- **Reads.** An `extract` needs only the `performed` rung: its value is the proof. A read that returns exactly
  the words of the heading it was recorded on, and is named after them, fails (`handlers.js::readOnlyTitle`), unless the
  person said the heading is the value (`extract.heading_ok`).
- **Parked runs.** `cancel_execution` with a paused run's id discards its park, which frees the run slot.

## 14.12 Chat for people who run

- **Attached files** (`conxa_compile/running/run_files.py`). `run_chat {files}` never puts them in the model's message. Code offers: one `.csv`/`.tsv`/`.xlsx` runs once per row, unless the workflow takes a file (then it is that file); a folder, for a workflow that takes one file, becomes a list with one run per file (§14.13); up to three images, PDFs or text files can be read (`run_files_read {workspace_id, skill, files}`, one call per file, values that disagree are dropped); the paths fill the workflow's upload field when it has exactly one. Refused when the admin keeps chat on this computer with no fallback. The app's "Auto approve" switch does the presses itself, never for a workflow with `ask_first` (a step that cannot be undone, an `agent_span`, a `call_workflow`, or unreadable steps), never for a password taken from the message or a spreadsheet that would be uploaded (it may have been meant as a list; the reply is `overrode`), and never for a schedule. A start nobody pressed is sent with `auto`, and `my_workflow_run` judges it again under the lock by the installed version: unless `ask_first` is exactly `false` it answers `needs_press`, nothing runs, and the card waits for the press.
- **Watched released runs ask before a step that cannot be undone** (owner), except one its author answered "No, just go ahead" for (owner): the build marks that step `run_without_asking` in `execution.json` and the engine does not pause before it, for anyone who runs the workflow. Chat's "Auto approve" still waits for the person's Run press. `computer_runtime.run_workflow` sends `_pause_before_irreversible` when the person started the run and may be asked (`attended and ask`); the engine parks before the first `destructive` step (`run.js`, RT-9 guard) and the app answers with an `ask` of "Yes, go ahead" / "No, stop here". "Yes" resumes with `_guard_release`; "No" calls `cancel_execution`. The parked step is held in `_GUARD_PENDING`, so a popup answer can never release it. Scheduled runs, triggered runs, list rows and dry runs never send the argument. A "confirm before" step the author put in is put to the person the same way ("Please confirm"). A failed run's result carries `reason`, one plain sentence from `failure_summary.summarize`.
- **Read on the computer.** `conxa_compile/running/chat_model.py` answers each message with no AI service and no network. A
  61 MB bundled model (`running/small_model/`, a cut-down GLiNER2, Apache 2.0, on `onnxruntime`) finds the words that name a
  workflow and the values for its inputs, exactly as typed. Code does the rest: the timetable (`cron_of`), "A, then B", and
  questions about past runs or the list of workflows. The model file is read on the first message (about 4 s, about 130 MB of
  memory), then a message takes under a second. `backend.py` imports it on the main thread: its native libraries can hang
  while loading if another thread is blocked reading stdin.
- **Menu.** The answer is `list`, `status`, `run`, `run_many`, `schedule` or `help`, and `run_chat.py::read` accepts only that:
  a real workflow number, real input names, a five-field schedule. A schedule whose time or day was not said has an empty
  `cron`, and the guided schedule asks. Anything else is `help`. Every sentence the person reads is written by code.
- **When a pick may run by itself.** `sure` is true only when every word of the message is the workflow's name, a value, an
  input's name or a filler, and no other workflow fits the same words. Otherwise the reply carries `overrode` and "Auto
  approve" leaves it for the person ("don't run X", "delete X", two look-alikes). A value that may have been cut short
  (`run_chat.cut_values`) is named on the card and also waits. A sensitive input is never read by the model: code takes it only when the message says it plainly ("password Hunter@2", "pin: 4411", `chat_model._passwords`), exactly as typed, and otherwise the form asks; a word of letters only needs quotes, ":" or "=", and "pin"/"passcode" count only when the secret field is called that. A run with a password from the message always waits for the person, who can press Show on the box. It is then kept as plain text on the computer, in the chat history and in a folder list (owner, 2026-12-30).
- **Nothing happens from the model.** `run` and `schedule` fill in the ordinary form; the person's button does it. The
  Scheduled list shows each schedule with Remove.
- **Billing and routing.** Chat messages cost nothing. Older installed apps still send task `run_chat` to the proxy
  (`usage_class=running_ai`, no machine slot).
- **Scheduler.** The packaged engine starting itself must empty `PKG_EXECPATH` (`scheduler_daemon.selfSpawnEnv`), and the
  host exe must bundle the vendored MCP **client** (`host/_pkg_stubs.js`). Without both, scheduled runs never fire. The
  app starts the scheduler when a schedule exists; it is registered to start at computer sign-in for the app's own
  runtime folder.

- **Chat names and attachments.** A chat is named after its first message, before the message is read, and
  `run_chat_flow._hide_passwords` hides any password first: everything after a password word goes, and what came before stays
  only when the password plainly follows the word; otherwise only plain words stay. An installed workflow's name stays whole.
  A name with nothing left in it becomes the workflow's name and "•••" once the message is read. Files attached and not sent are kept for
  each chat in memory (`store/attachStore.ts`), and files a message could not use go back to the chat they were sent in.

## 14.13 Running from a list

`conxa_compile/running/run_list.py`, all on the computer. CSV or Excel (first sheet), at most 2,000 rows and 10 MB. A row with more
values than there are column names is refused, never cut; UTF-16 with a byte-order mark is read, other binary-looking text refused.

- **Folder lists.** `run_files.folder_list` writes the list in `folder_lists/`: the upload field, any value said in the message, and each file's size and date (`File version`). Its name carries its content, so it is never written over. A row another folder list of the workflow already started is not run again (`run_list.tried`, states `before`); a file changed or removed since it was attached is not run (`changed`, looked at again on the next check); a folder that cannot be reached stops the list without marking anything. Its columns are the field names, so nothing is matched or asked about them.
- **Columns.** `list_match.code_match` first: the person's saved match for every column still in the file (the same
  headers keep it exactly, "Not in the list" included), then the same name, then a synonym group, token overlap or close spelling,
  then what is inside the column (only PAN, GSTIN and email, which are certain shapes). One column serves one field; a secret field is
  matched by code by name only. What code cannot match, the small model on the computer may suggest from the names and the first row, password columns included (owner, 2026-12-30); its pick is `how: "model"` and is confirmed like any guess. A score under 0.9 is `how: "similar"|"values"`: the person is asked about it,
  and nothing is checked, run or scheduled until they confirm it. `list_match.warnings` says when a chosen
  column does not look like the field. `list_open` also takes `match` (the person's picks, field to column, `""` = not in the
  list; a pick takes its column from a guess) and returns `sha` (which file this is: row numbers answered about another are
  dropped) and `unclear` (date or number columns code cannot read for sure). The screen offers no AI service for column matching:
  `cmd_list_suggest` stays in the backend, unused by the app. In it, the Running AI (task `run_list_match`) is asked about the fields
  code could not match for sure, shown only the other columns' names and the first three rows (sensitive and secret-looking columns
  hidden); its answer is dropped where the column is missing, taken, or fails the shape check, and what it picks is `how: "ai"`
  (also confirmed). If it cannot be reached the reply is code's own guesses with a note. No other call is made.
- **Tidying and checking.** `list_clean.py`, code only, applied in `run_list.values` before the reading: trim and
  collapse spaces, remove zero-width and non-breaking characters, upper-case and strip separators in PAN and GSTIN, lower-case an
  email, strip separators in a phone number, drop `.0` from an all-digit ID. A field's kind comes from its definition (`sensitive`,
  `format: date`, else the words in its name and label). A secret field is never touched. `list_clean.problem` is the second
  step: a PAN, GSTIN, email or phone that does not fit, an ID Excel shortened (1.2E+11), or a value outside the field's `pattern`.
  `run_list.check` returns such a row as `invalid` with the reason; `run_list.tidied` counts what tidying changed. The
  field definitions are kept in the journal, so a resumed or scheduled list tidies as it began.
- **Left-out rows and typed values.** `list_start` accepts `skip_rows` and `overrides` (row to field to value; never for a secret
  field). A left-out row is journaled `skipped` and never run; a typed value goes through the same
  tidy and reading as a cell. Neither changes the list's identity: reopening puts back a row that has not started and never touches
  one that has. The results file says "left out by you".
- **Guided conversations.** Schedule and Run from list are asked one thing at a time in the workflow's chat, with no
  model. Each is one `card` item (`guided_schedule` / `guided_list`) holding the answers, revised in place: `run_chat_open` with
  `kind: "schedule"|"list"` and optional `answers` appends it (a schedule may name no workflow), `run_guide_save` revises it
  (`state` open / running / done / closed). Typed values are kept only for the workflow's own fields and never for a secret one
  (`_guide_answers`). The renderer's question order is `lib/guide.ts`; while a card is `open` the message box is hidden. A list
  is never checked while another list is running, since a check writes the journal.
- **Before running.** Every row is checked for the required fields and the shape of each value; one bad row means nothing runs
  until the person fixes it or leaves it out. The person confirms the
  count ("anything it sends or saves happens N times").
- **Running.** One row per request (`cmd_list_step`), so it can stop between any two. A row is written to the journal
  before it runs, so a closed or crashed app never repeats it; such a row is reported as "check by hand". The list stops on an
  expired or unfinished sign-in (naming the application), a popup question, a row that needs the person's choice, or three
  failures in a row. A watched list row
  that needs a sign-in waits for it and the list screen says so (`cmd_list_step` passes `on_wait`); a sign-in lost in the
  middle of a row is never parked or restarted for a list row (`_trigger: "list"`), the row reports it. When the engine
  refuses for a sign-in before step 1 it says `not_started`, and only then is the row taken back out of the journal; an
  unattended list says that stop once (`scheduled_list.py`, status `nothing`) and carries on at a later look, once signed in. A row that finds another run or a schedule call holding
  this computer waits for it (up to 10 minutes) instead of failing the list. Reopening the same file, workflow and match continues;
  a changed file is a new list.
- **Judged steps.** `installed_workflows` returns `steps_sha`, the SHA-256 of the `execution.json` it judged.
  `list_start` keeps it, with `confirm_goals`, in the journal; each row, and each "Auto approve" run, sends it as `_steps_sha`.
  After its start-up sync `execute_skill` refuses when the installed file differs (`workflow_changed`): the row is not spent and
  the list stops until it is checked again. The engine also refuses a `resume_from` whose steps are not the ones the paused run
  was given. Pressed and scheduled runs (scheduled lists too) send no hash and run what is installed.
- **Results.** `<name> - results.csv` (never a password column), in Downloads for a list started in the app, beside the file for a scheduled one,
  with a second copy in Conxa's own folder: the rows, a result, and the values read or a plain reason. Cells from the list and from the website are formula-proofed (a plain signed number is left alone).
- **Dates and numbers.** A per-field reading (date order DMY/MDY/YMD; number decimal and thousands mark) is guessed by
  code, else set by the person (the unused `cmd_list_suggest` can also ask the Running AI, task `run_list_readings`),
  saved with the match, and applied by `run_list.normalize` when each row is read. A row whose value cannot be read
  that way is a problem row before anything runs. A date order the file itself does not prove is the one the recorded date
  box used (`date_pick` `display_format`, on the input as `date_order`), never one remembered from an earlier file; a date is
  converted to the box's format when typed. A number reading drops a leading or trailing currency mark (Rs, INR, ₹, $, €, £)
  and accepts a thousands mark only where a group of digits ends (1,234,567 or the Indian 12,34,567).
- **Stop at once.** A row failing as network, signed out, no permission or rate limited (`_meta["conxa/failure"]`) stops the list on that row;
  other failures still stop after three in a row.
- **Scheduled lists.** A schedule may carry `list: {folder, headers, match, readings}` (`scheduler_store.js`). When it fires the
  daemon starts the app's own backend, `backend --run-list <job.json>` (`CONXA_LIST_BACKEND`, set by the app when it starts the
  scheduler; only the packaged app has it), which runs `conxa_compile/running/scheduled_list.py`: newest list in the folder, same checks,
  journal and batch as an app run, `attended=False`, no question asked. A column the list was set up with that is gone (extra or moved columns are fine, a column is never guessed), a row needing a look (the reason is in the notice, never the value), a website question
  or an outage stop it with the reason (exit 3; some rows failed, or a row was started and never finished: 1, naming it). The same
  list dropped again (every row already in its journal) runs nothing, is put in `done/` and ends exit 3 with "every row had already
  run"; the person starts it over from the app (owner). Every
  run of a folder list, finished or not, is written to the scheduler's history and said in a notice; "no new list" is
  neither. A
  finished file and its results move to `done/` with an atomic rename (a file another program holds open stays, exit 3). A file
  written less than 60 s ago is waited for, and left for next time if it changed meanwhile (exit 3). The daemon
  records the backend's own message as `last_run` and shows a desktop notice on a non-zero exit. Without `CONXA_LIST_BACKEND`
  (a development run) the list is not run and the reason is recorded.

**A list with a "confirm before" step (owner).** The list screen asks one yes before the first row, naming the step and the row count. The yes is passed with each row (`approved`) and passes only that confirm-only step. Scheduled and triggered runs still stop.

## 14.14 Rules, failure kinds and the test set

- **Near-match picks** (`runtime/app/choice.js`): exact, normalised, then only as a near match: starts-with, all words,
  one spelling slip (a letter dropped, added or swapped with its neighbour, never changed; values of 8+ letters without
  digits). Each rung needs exactly one winner; any word containing a digit must appear whole, and a symbol the person
  wrote must agree. A near match acts only at 0.90 (§14.11). Strict (own name only) when a `destructive` step lies ahead
  in the step list, and always for popup choices. A near pick is reported in the run's warnings. Confirmed picks are
  saved per workflow (§14.11).
- **Failure kinds** (`app/services/failure_types.py`): each run failure code maps to a kind, stored on its audit entry;
  unmapped codes are `unknown` (`fault_*` codes are `website_fault`). The Audit page shows the known share.
- **Test set** (`python -m conxa_compile.scoreboard testset.json`): runs installed workflows, scores success, stopped and
  **wrong** (said it worked, expected text absent), appends to a JSON-lines log, and exits non-zero on a wrong result or
  a run over the memory limit (§14.15). Not built: the ~50 recorded workflows themselves, a nightly machine (LF-9).

## 14.14a AI fixes

- **Log.** `agent_span.js` keeps `state.actions[]` (kind, typed value, and each element's tag/role/type/name/test id; reading, waiting and scrolling are not kept) and returns it on `done`.
- **Steps.** `conxa_compile/compiler/ai_fix.py::steps_from_actions` builds ordinary steps (`IdentityBundle` signals: test id, role+name, text), binding a typed value to the input that held it in that run. No model-written selector.
- **Send.** `cmd_ai_fix_submit` splices the steps into the installed `execution.json` and posts it with the person's token. No screen calls it yet.
- **Cloud.** `api/ai_fix_routes.py`: `run` permission on the released group; the base must be the live version; `services/ai_fix_guard.check` (only the declared 1–20 steps replaced, page actions and their keys only, the irreversible flag neither added nor dropped, nothing outside `steps` changed); the stored file is rebuilt from the live one; stored `ready` with `origin: "ai_fix"` and the AI's source/model; patch-bumped version. Only the admin releases it (`POST /fixes/{id}/deploy` or the release route); there is no automatic approval. Audit `ai_fix_submitted` / `ai_fix_refused` / `ai_fix_released`.
- **Not built:** the engine path that resumes the parked failed run as a span driven by the app, the in-app consent and failed-step card, "Record again" and "Tell the owner", the builders' "Changed by an AI fix" label (LF-6).

## 14.14b Site rules, kinds and the nightly scoreboard

- **Rules** (`runtime/app/site_rules.js`, fixture `runtime/test/fixtures/site_rules_cases.json`): dates and numbers written in the site's own shape read from one recorded example (an ambiguous date such as 03/04/2026 is never guessed); a table row found by its content across pages up to a bound (`found`/`absent`/`ambiguous`/`unknown`); "page ready" (no request in flight, nothing busy, page unchanged for a quiet window, bounded); a downloaded file counts only when it exists and is not empty.
- **Not wired:** no engine code loads `site_rules.js` yet (LF-9). The download check (`file_not_downloaded`) is done by the step handlers themselves, and `pick_ambiguous` is wired.
- **Popups:** the run closes none by itself, cookie notices included (`dismiss_patterns.js`, §12.4a).
- **Kinds:** `ambiguous`, `unanswered`, `not_found` and `file_not_downloaded` are in `failure_types.py`. The Audit page shows the known share per week.
- **Consent:** `PUT /api/v1/workspace/ai/alerts {share_failure_shape}` (admin, default off, audited). Reporting the page shape of an unknown failure through `app_graph/scrub.py` is not built.
- **Scoreboard:** `scoreboard.five_numbers`; `testset/` (format and template), `scripts/nightly_scoreboard.{ps1,sh}`.

## 14.15 The 8 GB rule

- **Priority.** `CONXA_LOW_PRIORITY=1` (set for runs in the app, and by the scheduler daemon for itself) puts the engine
  below normal priority; the browser it starts inherits it (`runtime/app/low_priority.js`). Engines started otherwise are
  unchanged.
- **One scheduled run at a time** (`CONXA_MAX_CONCURRENT_RUNS` raises it). Others wait; a slot seen waiting runs however
  long the queue takes. A slot missed because the computer could not run it (past the catch-up grace) is announced on
  the computer. The app already runs one workflow or list row at a time.
- **One queue for the whole computer** (`runtime/app/run_slot.js`). The app and the scheduler each start their
  own engine, so every run (any trigger) takes one of `CONXA_MAX_CONCURRENT_RUNS` slots, kept as heartbeat lock files in
  `<data>/locks/run-slot-N.lock`, before the platform lock. The slot is released with the platform lock, including
  through a park. A scheduler tick holds due work back (`deferred`, never skipped) while another process holds the turn,
  and the waiting list is kept in `scheduler/queue.json` so a restart keeps its place. `computer_runtime.prepare()` does
  not stop a scheduler that is in the middle of a run.
- **Start at login** (one entry per account). `computer_runtime.start_scheduler` runs
  `runner autostart on` on every start, so a lost entry comes back. Each account folder has its own entry, named from a
  hash of `CONXA_DIR`: the Startup shortcut (Windows, a hidden PowerShell) or LaunchAgent (Mac), carrying this account's
  `CONXA_DIR` / `CONXA_DATA_DIR` / `CONXA_APP_DIR` (`scheduler_cli.autostartEnv`). A shared-name entry is removed
  only by the account it starts. Signing out removes this account's entry and stops the scheduler.
- **Memory.** The test set's scoreboard records the peak memory of each run's programs and fails the night over 1 GB.
- **Not built:** an idle-memory check (under 300 MB); unloading building tools when idle. A recorded copy or paste step still uses the computer's clipboard.

**Run-follow, clipboard and idle memory.**
- *Run-follow.* A watched run from My workflows gets a panel view: the app's Python backend inherits `CONXA_HOST_BROWSER_CDP` / `CONXA_HOST_CONTROL_URL` from Electron, the engine inherits them from the backend, and `AppChrome` shows any run the panel reports.
- *Clipboard.* The first `clipboard_write` of a run keeps what the person had copied (`handlers.restoreClipboard`); it is put back when the run ends, not on a pause, and an unreadable clipboard is left alone. A page's own copy button is not affected.
- *Idle.* The scheduler's engine is stopped after 2 idle minutes (`CONXA_SCHEDULER_IDLE_MS`, checked every 30 s) and the app's cached engine after 2, longer while a run is paused on a question. `scripts/measure_memory.py <pid>` measures the app idle and running (LF-10).
