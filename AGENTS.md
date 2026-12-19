# AGENTS.md

This file is guidance for Codex when working in this repository. `CLAUDE.md` holds the same project rules for Claude Code; its **Key invariants** section is binding here too.

---

## What This Is

Conxa learns a browser task by watching a person do it once, then does it the same way every time, on that person's own computer. Companies use it to automate their own repetitive browser work. First market: accounting firms and stockbrokers in India, on the GST, Income Tax, MCA, TRACES, NSE and BSE websites. Next: banks, insurers, public-sector bodies and other regulated businesses.

Promise: *"Show it once. It runs on your computer, the same way, every time."*

- **One app, called Conxa, for everyone** (Windows; Mac built, never tested on a real Mac). A person builds and runs workflows in it; what they see depends on their role and groups. There is no separate run-only app, no per-company installer, and no link to outside AI apps.
- **Three roles:** the **admin** (usually one; an admin can make more: access, approval, AI choice, audit trail), **authors** (teach and test workflows) and **staff** (run them by button, form, spreadsheet, chat or schedule).
- **Flow:** an author records a workflow, answers every question Conxa asks, tests it and submits it. The admin approves it and releases it to groups. Every computer in those groups gets it automatically.
- **The cloud coordinates** (sign-in, approval, sync, audit, billing, AI proxy). It never records, compiles or executes.

```
Author's computer            Conxa Cloud                  Staff computers
─────────────────            ───────────                  ───────────────
Conxa app                →   Render + Vercel          →   Conxa app
Record + compile locally     Approve / release / sync     Run locally, no AI
                             Audit / bill / AI proxy
```

### Product rules (`docs/PRD.md` §15)

Apply these to every change. Their code-level forms are the Key invariants in `CLAUDE.md`.

1. **Reliable over impressive.** Simple and medium tasks that always work, climbed one level at a time (`PRD.md` §8). Reliability comes from a coded rule for each small situation, not from more AI.
2. **No AI while a task runs.** AI helps build a workflow, prepare a run (read a list, a request in words) and fix a failed run, the last only after the person says yes. The steps themselves never call a model.
3. **Ask, don't guess.** If a person is watching, ask. If nobody is, stop safely and alert. Never answer a consequential question on anyone's behalf.
4. **The customer's data stays with the customer.** A run sends the cloud only an audit line (who ran what, when, whether it worked). The admin picks the AI for building and, separately, for everyday help; nothing ever falls back to Conxa's AI without the admin's say.
5. **The admin decides** who gets what, which AI is used, and which changes go live, AI fixes included.
6. **Never in the way.** Built for an ordinary 8 GB laptop: own browser, never the person's mouse, keyboard, focus or clipboard, low priority, one run at a time per computer by default.
7. **Simple first, detail on request.** The default path needs no technical knowledge and uses plain words. Technical controls sit one click behind the simple view; never remove one to simplify a screen. Anything doable in the editor can be asked for in chat, and the reverse.

Never write "100% reliable" or "fixes itself every time" in product text; state measured numbers.

---

## Documentation — Read First

The `docs/` folder is the source of truth. Before non-trivial changes, read the relevant doc rather than inferring from code alone.

| Doc | Read it when… |
|---|---|
| [`docs/PRD.md`](docs/PRD.md) | Understanding what Conxa is, who pays, positioning, owner decisions and open questions (§16). Plain-language v4. **Do not edit for individual features.** Technical version: [`docs/archive/PRD-2026-12-06-v3.1.md`](docs/archive/PRD-2026-12-06-v3.1.md). |
| [`docs/Positioning-Local-First.md`](docs/Positioning-Local-First.md) | Understanding the local-first direction: each section's owner decision, then suggestions on how to build it. |
| [`docs/TRD.md`](docs/TRD.md) | Touching the recorder, compiler, runtime, auth, API surface or recovery cascade. Authoritative architecture. |
| [`docs/App-Flow.md`](docs/App-Flow.md) | Changing a user flow end to end. |
| [`docs/Backend-Schema.md`](docs/Backend-Schema.md) | Changing data models, API endpoints, KV namespaces or telemetry events. |
| [`docs/UI-UX-Brief.md`](docs/UI-UX-Brief.md) | Changing any screen. Also read that app's `PRODUCT.md` + `DESIGN.md` (`conxa-cloud/frontend/`, `conxa-builder/electron/renderer/`). |
| [`docs/Security.md`](docs/Security.md) | Touching auth, roles, billing or any security-sensitive surface. Gap tracker (SG-01…). |
| [`docs/Audit-and-Control.md`](docs/Audit-and-Control.md) | Touching admin control or the audit trail. |
| [`docs/Auth-and-Updater.md`](docs/Auth-and-Updater.md) | Touching sign-in or either auto-updater. |
| [`docs/cost_model.md`](docs/cost_model.md) | Making decisions that affect LLM usage or pricing. |
| [`docs/Implementation-Plan.md`](docs/Implementation-Plan.md) | Starting an engineering task from the roadmap. |
| [`SHIP-GUIDE.md`](SHIP-GUIDE.md) | Shipping a release. |
| [`TODO.md`](TODO.md) / [`Done.md`](Done.md) | The backlog / completed items. |
| [`docs/archive/`](docs/archive/) | History only. Popup and understanding-first designs live in `docs/archive/MDs/`. Read `docs/archive/MDs/refactors/PHASE_4_REFACTOR_REPORT.md` before trying to split `config.py` again. |

---

## Working Principles

1. **Think before coding.** State assumptions. If multiple interpretations exist, surface them — don't silently pick one. If a simpler approach exists, call it out. If something is unclear, stop and ask.
2. **Simplicity first.** Write the minimum code needed. No speculative abstractions, no configurability for single-use code, no handling for impossible scenarios. If 200 lines could be 50, rewrite it.
3. **Surgical changes.** Touch only what the task requires. Don't refactor unrelated code; mention issues rather than fixing them. Match existing style. Every changed line must trace to the task. If your changes leave unused code, remove only what *you* introduced.
4. **Goal-driven.** Define success → implement → verify. Bug → reproduce → fix → verify. Refactor → ensure no behavior change.
5. **Never commit or push until the user tells you to.** Leave changes uncommitted. Earlier approval does not carry over to later changes.
6. **No advisor on Opus.** When the main agent is running on Opus, do not call the `advisor` tool.

### Token and file constraints

- Don't read files larger than ~25 KB completely. Use `offset`/`limit`, or `grep` to find the relevant chunk first.
- Session artifacts (`data/sessions/<id>/events.jsonl`, screenshots, compile reports) can be very large — always scope reads.

### Artifacts

- Whenever the user asks to create an artifact, also save a copy in `docs/artifacts/<artifact_name>`.

---

## Repository Layout

```
packages/conxa-core/        Shared Python foundation — pip package `conxa_core`
  conxa_core/               Installed by BOTH cloud backend and the Conxa app
    config.py               Pydantic settings (env_prefix=SKILL_)
    db.py                   Dual store: Postgres (cloud) / filesystem (app) + healthcheck()
    models/                 Pydantic schemas: SkillPackage, RecordedEvent, Workflow, SkillPack
    storage/                JSON/SQLite stores, snapshots, workflow_store, skill_pack_store, skill_packages.py
    llm/                    Router protocol + get/set_router singleton + shared OpenAI-compatible engine
    studio_sync_files.py    What Studio sync may move (never video, screenshots, downloads, sign-ins)
    metrics/, progress.py, workspace.py

conxa-builder/              The Conxa app (code name Build Studio) — builds AND runs, all locally
  electron/                 Electron main + React renderer (Vite + TypeScript)
  python/                   Python stdio backend (spawned by Electron; depends on conxa-core)
    backend.py              JSON-RPC dispatcher; wires cloud proxy via conxa_core.llm.set_router
    handlers/               cmd_* RPC handlers by domain; protocol.py holds the shared substrate
    services/               auth_service, bootstrap, llm_proxy_client, metadata_reporter
    conxa_compile/          Full local pipeline (no cloud involvement):
      recorder/             Playwright capture + injected bridge.js
      pipeline/             Normalize / dedupe / enrich recorded events
      compiler/             Events → SkillPackage (identity_bundle, selector_grammar, build,
                            second_opinion, patch = 1-click fix, ai_fix = steps from an AI fix)
      conversation/         Questions, lifecycle, chat actions (Confirm cards)
      editor/               Workflow editor service + capability manifest (ADDRESS_KEYS)
      llm/                  call_llm() dispatcher and task clients
      run_chat.py           Chat for people who run workflows (names and inputs only)
      run_list.py           One run per spreadsheet row, journaled, never twice
      computer_runtime.py   Drives the runtime for a run the person started
      skill_package_builder.py, conxa_runtime.py, storage/, anchors/, confidence/, policy/

conxa-cloud/                Thin cloud — auth / approval / sync / audit / billing / AI proxy / dashboard
  backend/app/              FastAPI (NO recorder/compiler/Playwright)
    api/                    All routes under /api/v1 (release, ai_fix, tracking, updates, llm_proxy, …)
    services/               access (roles, groups), ai_settings, company_ai, ai_fix_guard, llm_metering, …
  frontend/                 Next.js dashboard (admin: people, groups, releases, AI settings, billing)
  tests/                    pytest suite (core + compile + cloud)
  pytest.ini                pythonpath = backend ../conxa-builder/python ../packages/conxa-core

runtime/                    Node engine under ~/.conxa/, driven by the Conxa app over stdio
  host/                     Files frozen into the host exe (bootstrap.js, cli_sync, min_host gate…)
  app/                      Disk-resident app layer, independently updated:
                            server.js, run.js, resolver.js, cascade.js, recovery.js, handlers.js,
                            tabs.js, sync.js, tracker.js, scheduler_daemon.js, run_slot.js,
                            handover.js, page_geometry.js, page_scripts.js, agent_span.js, …
  test/unit/, test/e2e/     Offline unit tests (`npm test`); browser/exe gates (gate_replay.js)

data/                       Local state: sessions/, workflows/, skills/, cache/, chromium/
docs/                       See the table above
```

---

## Common Commands

```bash
.\scripts\setup.ps1                                   # first-time setup (Windows); ./scripts/setup.sh on macOS/Linux
cd conxa-builder/electron && npm run dev              # the Conxa app
cd conxa-cloud && pytest -q -n auto tests             # Python tests (core + compile + cloud), always in parallel (pytest-xdist)
cd conxa-cloud/backend && uvicorn app.main:app --reload --port 8000
cd conxa-cloud/frontend && npm run dev | npm run lint | npm run build
cd runtime && npm test | npm run build:win | npm run build:mac
```

Compile tools need `conxa_compile` on the path:

```bash
cd conxa-cloud
PYTHONPATH=../conxa-builder/python python scripts/recompile_session.py <session_id>
```

Config: copy `.env.example` to `.env`. All backend settings use the `SKILL_` prefix (`packages/conxa-core/conxa_core/config.py`). Provider keys: `conxa-cloud/backend/ROUTER_SETUP.md`.

---

## Architecture — quick orientation

Full reference: [`docs/TRD.md`](docs/TRD.md). Read it before touching the recorder, compiler or runtime.

- **Building** (`conxa-builder/python/conxa_compile/`): `bridge.js` → `session.py` → `pipeline/run.py` → `compiler/build.py` → `skill_package_builder.py`. All local. AI (the admin's Building AI) helps understand the recording and ask questions; it never writes selectors on the primary compile path (`IdentityBundle` + `selector_grammar.py` only).
- **Running** (`runtime/`): the Conxa app drives the runtime engine over stdio. A run uses no AI by default (recovery ceiling 2). Tier A recovery costs zero tokens. An AI fix of a failed run happens only after the person says yes, and its steps are rebuilt by code (`compiler/ai_fix.py`). One run at a time per computer by default (`run_slot.js`, `CONXA_MAX_CONCURRENT_RUNS`); the scheduler (`scheduler_daemon.js`) starts at login and uses the same queue.
- **Everyday AI** (chat, reading a spreadsheet, AI fixes) uses the admin's Running AI: Conxa's AI, the company's own AI, or a local model on computers with 12 GB of memory or more. A company on its own AI is called directly from the computer; the proxy answers `409 company_ai_required`.
- **Cloud** (`conxa-cloud/`): coordination only. Roles and permissions come from `services/access.py`, never from the client.
- **Runtime layers:** host exe (`@yao-pkg/pkg`, built `--no-bytecode`, `bootstrap.js` + stubs; tagged `host-vX.Y.Z`) and the app layer (`~/.conxa/conxa-app/`, tagged `app-vX.Y.Z`, `min_host`-gated, versioned rollback). Mac builds publish only to `conxa_runtime_mac_arm64` / `conxa_runtime_mac_x64`.

### Where to look first

| Concern | Code path |
|---|---|
| Recorder → compile → run | `conxa_compile/recorder/bridge.js` → `pipeline/` → `compiler/build.py` → `runtime/app/run.js` |
| Element identity | `compiler/identity_bundle.py`, `selector_grammar.py`, `stable_hash.py`; runtime `resolver.js` + `resolve_adapter.js` |
| Recovery | `runtime/app/cascade.js` + `recovery.js`; canonical table `docs/TRD.md` §10.1 |
| Questions and lifecycle | `conversation/unknowns.py`, `scoring.py`, `derive_lifecycle`, `conversation/actions.py` |
| Popups and asking during a run | `run.js::askWhichOption`, `pick_memory.js`, `computer_runtime.run_workflow`, `desktop_notify.js` |
| Company AI | `conxa-cloud/backend/app/services/ai_settings.py`, `conxa-builder/python/services/company_ai.py` |
| AI fixes | `compiler/ai_fix.py`, `api/ai_fix_routes.py`, `services/ai_fix_guard.py` |
| Spreadsheets and chat | `conxa_compile/run_list.py`, `run_chat.py` |
| Sync | `runtime/app/sync.js` ↔ `skillpack_update_routes.py` (`POST /computer-sign-in`, the person's own token) |
| Audit / usage | `runtime/app/tracker.js` (codes and counts only) → `tracking_routes.py` |
| Auth | app: `services/auth_service.py`; runtime: `auth_manager.js`; cloud: `api/security.py` |

---

## Deployment

- **Cloud backend** on Render, root `conxa-cloud/backend`. `build.sh` installs `packages/conxa-core` then `requirements.txt`; `start.sh` runs uvicorn. `GET /readyz` gates deploys, `GET /healthz` is liveness. With `SKILL_AUTH_REQUIRED=true` the app refuses to start without its database, Clerk, CORS, Cashfree and LLM settings.
- **Cloud frontend** on Vercel, root `conxa-cloud/frontend`. `/api/v1/*` proxies to `API_ORIGIN`.
- **Runtime** ships as the host exe and the app layer, both SHA-256 checked, self-updating from `/api/v1/updates/runtime-manifest`. Releases: `SHIP-GUIDE.md`.

---

## Key Invariants

Non-negotiable. The full, current list is **`CLAUDE.md` → Key invariants**; read it before any change to the compiler, runtime, cloud access or chat. The most often broken ones:

- The cloud never records, compiles or executes. All API routes live under `/api/v1`.
- Auth files (`auth/auth.json`, storageState, credentials) never enter build output (`skill_package_builder.py`).
- No AI runs inside a task. Recovery never calls a model on its own; an AI fix needs the person's yes and the admin's release.
- No quiet fallback to Conxa's AI for a company on its own AI.
- Chat sees only names, input names, run status and the person's own message, never what a run read or returned. It proposes; the person's button runs.
- No LLM writes selector strings on the primary compile path. The resolver never picks `candidate[0]` without the 0.15 margin.
- A decision popup is never answered on anyone's behalf: ask if watched, stop and alert if not.
- Conxa registers itself with no outside AI app and never edits another program's settings.
- Host exe built `--no-bytecode`; `bootstrap.js` enforces `min_host`.

---

## Maintaining the Docs

After significant changes, update the matching doc: architecture, auth or recovery → `TRD.md`; endpoints or data models → `TRD.md` + `Backend-Schema.md`; user flows → `App-Flow.md`; screens → `UI-UX-Brief.md`. Bug fixes, refactors, config and test changes need no doc update.

**PRD.md** changes only for company-level strategy shifts (new market, business model, distribution, core value proposition), never for features, fixes or shipped phases.

**TODO.md:** when an item is done, cut it out of `TODO.md` and file it in `Done.md` under its area (BUILD, EXEC, RT…) in ID order, with a `**Resolved:** YYYY-MM-DD` line and one line on the fix; update the summary table and any cross-references. Add newly found open work to `TODO.md`.

**FIX.md:** after every prompt that changes code, docs or product behavior, add an entry a non-technical person understands on first read: a bold title ending in ` — YYYY-MM-DD`, then 2–4 short plain sentences (the problem, what changed, why it matters), no code names or jargon, ending with a line `— YYYY-MM-DD`. When `FIX.md` spans more than one day, move older entries into `docs/archive/fix-log/FIX-<YYYY-MM-DD>.md`, add a row to that folder's `INDEX.md`, and keep only today's entries live.
