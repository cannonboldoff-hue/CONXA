# AGENTS.md

This file is guidance for Codex when working in this repository.

---

## What This Is

Conxa is an AI-native automation platform. SaaS companies record browser workflows in the Build Studio (Electron + Python, Windows), compile them into structured skill packages with multi-signal element identity and self-healing recovery, publish them to the Conxa Cloud, and distribute them to end customers as `.exe` installers that run via Codex Desktop's MCP protocol. Execution is entirely local on the customer's machine — the cloud is coordination infrastructure, not an execution environment.

Three systems, three owners:

```
Company (SaaS vendor)        Conxa Cloud              Customer (end user)
─────────────────────        ───────────              ──────────────────
Build Studio (Windows)  →    Render + Vercel      →   Runtime (Codex Desktop)
Record + compile locally     Proxy / host / bill      Execute locally via MCP
```

---

## Documentation — Read First

The `docs/` folder is the authoritative source of truth for this codebase. Before making non-trivial changes, read the relevant doc rather than inferring from code alone.

| Doc | Read it when… |
|---|---|
| [`docs/TRD.md`](docs/TRD.md) | Touching the recorder, compiler, runtime, auth flows, API surface, or recovery cascade. This is the authoritative technical deep-dive: architecture, all auth flows with sequence diagrams, pipeline stages, data contracts, security model, known gaps. |
| [`docs/App-Flow.md`](docs/App-Flow.md) | Changing how a user flow works end-to-end — onboarding, record, compile, build, install, execute, update. |
| [`docs/Backend-Schema.md`](docs/Backend-Schema.md) | Changing data models, adding API endpoints, modifying KV namespaces, or changing telemetry event schemas. Contains ERD diagrams and full API contracts with request/response examples. |
| [`docs/UI-UX-Brief.md`](docs/UI-UX-Brief.md) | Changing any screen in the Build Studio or Cloud Dashboard. Documents every screen's purpose, inputs, outputs, and known UX issues. |
| [`docs/Implementation-Plan.md`](docs/Implementation-Plan.md) | Starting on a new engineering task. Contains the prioritised 4-phase roadmap with specific files to change and risk assessments per item. |
| [`docs/PRD.md`](docs/PRD.md) | Understanding product goals, personas, positioning, or long-term strategy. **Do not edit for individual features** — see doc maintenance rules below. |
| [`docs/cost_model.md`](docs/cost_model.md) | Making decisions that affect LLM usage at compile or execution time. |
| [`docs/Security.md`](docs/Security.md) | Touching auth, RBAC, billing, or any security-sensitive surface. Numbered gap tracker (SG-01…) with fix status, cross-referenced from `docs/TRD.md` §15/§17. |
| [`docs/Sales-Blockers.md`](docs/Sales-Blockers.md) | Checking what's still blocking an enterprise sale. Sales-framed view of the same Phase 1/2 checklist tracked in `docs/Implementation-Plan.md`. |
| [`docs/Auth-and-Updater.md`](docs/Auth-and-Updater.md) | Touching Build Studio auth (Clerk PKCE), runtime auth (per-company sync token), or either auto-updater (Build Studio electron-updater, runtime manifest-driven self-update). |
| [`SHIP-GUIDE.md`](SHIP-GUIDE.md) | Shipping a release — dev/prod promotion workflow, channel tagging, runtime host/app versioning. |
| [`research-analysis/07-go-to-market/agentic-discovery-strategy.md`](research-analysis/07-go-to-market/agentic-discovery-strategy.md) | Understanding how multi-agent skill discovery and the durability flywheel are gated and governed. |
| [`docs/archive/`](docs/archive/) | Looking for historical context only — superseded reports and rotated `FIX.md` logs. Not current guidance. Includes `docs/archive/refactors/PHASE_4_REFACTOR_REPORT.md`, which documents a failed approach to splitting `config.py` — read it before attempting that refactor again. |
| [`TODO.md`](TODO.md) | Picking up new engineering work. The single prioritized backlog spanning documentation, architecture, and every subsystem. |

---

## Working Principles

1. **Think before coding.** State assumptions. If multiple interpretations exist, surface them — don't silently pick one. If a simpler approach exists, call it out. If something is unclear, stop and ask.
2. **Simplicity first.** Write the minimum code needed. No speculative abstractions, no configurability for single-use code, no handling for impossible scenarios. If 200 lines could be 50, rewrite it.
3. **Surgical changes.** Touch only what the task requires. Don't refactor unrelated code; mention issues rather than fixing them. Match existing style. Every changed line must trace to the task. If your changes leave unused code, remove only what *you* introduced.
4. **Goal-driven.** Define success → implement → verify. Bug → reproduce → fix → verify. Refactor → ensure no behavior change.

### Token and file constraints

- Don't read files larger than ~25 KB completely. Use `offset`/`limit`, or `grep`/`tail` to find the relevant chunk first.
- Session artifacts (`data/sessions/<id>/events.jsonl`, screenshots, compile reports) can be very large — always scope reads.

### Artifacts

- Whenever the user asks to create an artifact, also save a copy in `docs/artifacts/<artifact_name>`.

---

## Repository Layout

```
packages/conxa-core/        Shared Python foundation — pip package `conxa_core`
  conxa_core/               Installed by BOTH cloud backend and Build Studio
    config.py               Pydantic settings (env_prefix=SKILL_)
    db.py                   Dual store: Postgres (cloud) / filesystem (Studio) + healthcheck()
    models/                 Pydantic schemas: SkillPackage, RecordedEvent, Workflow, SkillPack
    storage/                JSON/SQLite stores, snapshots, workflow_store, skill_pack_store, skill_packages.py
                            (read/list side only — generation lives in conxa_compile, see below)
    llm/                    Router protocol + get/set_router singleton + shared OpenAI-compatible
                            HTTP/prompt-building engine (client.py) — the cloud's own provider
                            router imports this; the pipeline's call_llm() lives in conxa_compile
    metrics/, progress.py, workspace.py
  pyproject.toml            No bundled templates — those ship with conxa_compile now

conxa-builder/              Electron desktop studio — records + compiles + builds LOCALLY (Windows)
  electron/                 Electron main + React renderer (Vite + TypeScript)
  python/                   Python stdio backend (spawned by Electron; depends on conxa-core)
    backend.py              JSON-RPC dispatcher; wires cloud proxy via conxa_core.llm.set_router
    handlers/               cmd_* RPC handlers, grouped by domain, mixed into the Backend class;
                            protocol.py holds the shared substrate (_CommandError, event emission)
    requirements.txt        playwright, Pillow, bs4, lxml  (conxa-core installed separately)
    services/               auth_service, bootstrap, llm_proxy_client, metadata_reporter
    conxa_compile/          Full local pipeline (no cloud involvement):
      recorder/             Playwright capture + injected bridge.js
      pipeline/             Normalize / dedupe / enrich recorded events
      compiler/             Events → SkillPackage (selectors, assertions, recovery, fingerprint)
        identity_bundle.py  IdentityBundle/IdentitySignal with durability scoring + orthogonality classes
        selector_grammar.py Deterministic Playwright grammar generator (internal:role/testid/text + relational)
        stable_hash.py      Dynamic-class-stripped SHA-256 hash for stable fingerprinting
        selector_filters.py Anchor quality gates: is_low_quality_anchor, ephemeral anchor filtering
        selector_score.py   Confidence scoring from IdentityBundle signal quality
        build.py            _build_intent_graph (was _llm_compile_selectors); IdentityBundle runs before _build_target
      editor/               Workflow editor service + DTOs + patch gate
      llm/                  client.py — call_llm() dispatcher (routes through conxa_core.llm's
                            installed router); task clients (intent, relational vision anchor,
                            recovery, workflow intent graph, selector_regeneration.py — user-edit
                            re-compile only, see Key Invariants)
      storage/              skill_packages_build.py — bundle generation/write/delete/rename
                            (read/list side is conxa_core.storage.skill_packages); formatters,
                            templates
      skill_package_templates/, installer_templates/   Templates copied into generated bundles/installers
      skill_pack_build_log.py  Request-scoped build log for skill-pack writes
      anchors/, confidence/, policy/
      skill_package_builder.py, installer_builder.py, conxa_runtime.py
  pyinstaller.spec          Bundles conxa_core + conxa_compile into dist/backend/


conxa-cloud/                Thin cloud SaaS — proxy / auth / billing / dashboard / hosting
  backend/                  FastAPI (depends on conxa-core; NO recorder/compiler/Playwright)
    app/
      main.py               Routers + fail-fast prod config validation + /healthz, /readyz
      api/                  llm_proxy, cashfree, product, publish, skillpack_update,
                            updates, tracking, job, workflows, security, entitlement_routes,
                            manifest_signer, installer_storage, skillpack_storage
      llm/router.py         Multi-provider pool: Groq, Google AI Studio, NVIDIA NIM
      services/             saas, rbac, llm_metering, jobs
    requirements.txt, build.sh, start.sh, Dockerfile, ROUTER_SETUP.md
  frontend/                 Next.js 16 dashboard (Dashboard, Skill Packages, Billing, Team, Settings)
    package.json            Clerk, TanStack Query, Tailwind 4, shadcn/ui, Framer Motion
  scripts/                  recompile_session.py, test_plugin.py
  tests/                    pytest suite (core + compile + cloud)
  pytest.ini                pythonpath = backend ../conxa-builder/python ../packages/conxa-core

runtime/                    Node.js MCP server — ships to ~/.conxa/ on customer machine.
                            Two source folders make the release boundary visible:
                            edit host/ → ship a host-vX.Y.Z release; edit app/ → ship
                            an app-vX.Y.Z release (host-manifest.json + check scripts
                            at runtime/ root enforce the exact membership in CI).
  host/                     Files FROZEN INTO THE HOST EXE (pkg bundles these from
                            bootstrap.js's require graph — see host-manifest.json):
    bootstrap.js            Entry point loaded by host exe; enforces min_host compat; loads disk-resident app layer
    _pkg_stubs.js           Static dependency stubs bundled into host exe (makes node_modules available to app layer)
    mcp_register.js         register-mcp / unregister-mcp orchestrator (+ mcp_hosts_toml/yaml, config_edit_toml/yaml)
    cli_sync.js             Install-time `sync` subcommand (min_host-gated)
    min_host_gate.js        Pure, unit-tested min_host semver gate (shared with cli_sync)
  app/                      Disk-resident app layer (obfuscated JS, ships as conxa-app zip).
                            Some files here (env, http_client, host_bridge, version_manager,
                            manifest_manager, install_identity, config_edit, mcp_hosts) are ALSO
                            bundled into the exe — dual-shipped, listed in host-manifest.json:
    server.js               MCP stdio server (@modelcontextprotocol/sdk); extracts to cli_installer.js,
                            recovery_park.js, failure_response.js, tool_defs.js beside it
    run.js                  Run-plan orchestration + public barrel; engine seams extracted to
                            interpolate/step_utils/run_config/recovery_log/retry_budget/resolution/
                            assertions/locators/handlers/cascade/uploads (one-way deps)
    resolver.js             Pure, browser-independent element resolver — durability-walk + uniqueness/margin gate
    resolve_adapter.js      Browser-side adapter: pre-gathers candidate descriptors from live Playwright page for resolver.js
    recovery.js             L1 exception ladder + L2 a11y/re-hover/dialog (Tier A, zero LLM tokens;
                            purity CI-guarded by app/check_recovery_purity.js)
    install_identity.js     Writes version.json and integrity metadata for the app layer on first install
    skill_loader.js         Skill pack loading + input validation
    browser.js              Playwright browser lifecycle
    auth_manager.js         Per-company token via keytar; AES-256-GCM session encryption
    sync.js                 Skill pack delta sync with SHA-256 atomic writes
    tracker.js              Telemetry batching → POST /tracking/{co}/events
  package.json              @yao-pkg/pkg bundles for win/mac; version = host exe version
  test/unit/                Offline unit tests (`npm test`)
  test/e2e/                 Browser/exe-dependent gates: gate_replay.js (execution gate CI fixture),
                            gate_recovery_ceiling.js, integration scripts

data/                       Runtime state: sessions/, workflows/, skills/, saas/, cache/, chromium/

.github/workflows/
  build-runtime-host.yml    CI: builds host exe (--no-bytecode), tags host-vX.Y.Z releases
  build-runtime-app.yml     CI: obfuscates disk-resident app layer, tags app-vX.Y.Z releases;
                            execution gate (gate_replay.js, real skill replay against the
                            MIN_HOST exe) runs before the zip/release/publish steps and
                            fails the build if the app layer can't replay under MIN_HOST
  build-studio.yml          CI: Electron + Python bundle
  promote-release.yml       CI: dev→stable channel promotion, Ed25519 re-signing (see docs/TRD.md §16)

docs/
  TRD.md                    Authoritative technical deep-dive
  PRD.md                    Product strategy — vision, personas, positioning, roadmap
  App-Flow.md               End-to-end user flows with Mermaid diagrams
  Backend-Schema.md         Data models, API contracts, ERD diagrams, KV namespace map
  UI-UX-Brief.md            Every screen in Build Studio and Cloud Dashboard; UX issues
  Implementation-Plan.md    Prioritised engineering roadmap across 4 phases
  Security.md               Numbered security-gap tracker (SG-01…) with fix status
  Sales-Blockers.md         Sales/GTM-framed gap tracker — what blocks the first enterprise sale
  Auth-and-Updater.md       Build Studio + runtime auth flows and both auto-updaters
  cost_model.md             Unit economics — LLM cost per compile, hosting, revenue model
  archive/                  Superseded reports, refactor case studies, rotated FIX.md logs
```

---

## Common Commands

### Developer setup (first-time)

```powershell
# Windows — run once after cloning
.\scripts\setup.ps1
```

```bash
# macOS / Linux — run once after cloning
./scripts/setup.sh
```

Both scripts install: conxa-core, Build Studio Python deps, Playwright Chromium, Electron node_modules, runtime node_modules.

After setup, start the dev server:

```bash
cd conxa-builder/electron && npm run dev
```

### Cloud backend

```bash
# Install shared foundation first (editable for dev), then cloud deps
pip install -e packages/conxa-core
cd conxa-cloud/backend && pip install -r requirements.txt   # or ./build.sh (used by Render)

# Run the API server (no Playwright — cloud does not record or compile)
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
# start.sh runs the same without --reload, binding to $PORT

# Tests — run from conxa-cloud/
# pytest.ini puts backend, conxa-builder/python, and packages/conxa-core on the path
cd .. && pytest -q tests

# Compile tools require conxa_compile on PYTHONPATH
PYTHONPATH=../conxa-builder/python python scripts/recompile_session.py <session_id>
PYTHONPATH=../conxa-builder/python python scripts/test_plugin.py <plugin-slug> --skip-phase2 --skip-phase5
```

### Build Studio backend (local pipeline)

```bash
pip install -e packages/conxa-core
cd conxa-builder/python && pip install -r requirements.txt && python -m playwright install chromium
python backend.py   # stdio JSON-RPC backend — normally spawned by Electron, not run directly
```

### Cloud frontend

```bash
cd conxa-cloud/frontend
npm install
npm run dev       # local dev server
npm run lint      # eslint
npm run build     # production build (Vercel)
```

### Runtime (Node.js MCP)

```bash
cd runtime
npm install
npm start                     # node server.js — MCP stdio mode
npm run build:win             # @yao-pkg/pkg → dist/runtime-win.exe
npm run build:mac             # @yao-pkg/pkg → dist/runtime-mac
```

### Configuration

Copy `.env.example` → `.env`. All backend settings use the `SKILL_` env prefix — see `packages/conxa-core/conxa_core/config.py`. LLM provider keys feed the multi-provider router — see `conxa-cloud/backend/ROUTER_SETUP.md`. Groq, Google AI Studio, and NVIDIA NIM are enabled by default.

---

## Architecture

The full technical reference — pipeline stages, runtime filesystem layout, all auth flows, recovery cascade tiers, API surface, and known gaps — is in **[`docs/TRD.md`](docs/TRD.md)**. Read it before touching the recorder, compiler, or runtime.

Quick orientation:

- **Build Studio** (`conxa-builder/python/conxa_compile/`): `bridge.js` → `session.py` → `pipeline/run.py` → `compiler/build.py` → `skill_package_builder.py`. All local. Cloud is not involved. Compiler uses `IdentityBundle` as sole identity source on the primary compile path — LLM writes selector strings only via the 1-click fix API's re-compile path (see Key Invariants); otherwise LLM is limited to intent, vision anchors, recovery, and the intent graph.
- **Cloud** (`conxa-cloud/`): coordination only — LLM proxy, skill pack hosting, telemetry ingest, billing. Does not record, compile, or execute.
- **Runtime** (`runtime/`): two-layer architecture on the customer's machine.
  - **Host exe** (`@yao-pkg/pkg`, built `--no-bytecode`): bundles `bootstrap.js` + `_pkg_stubs.js` only. Provides `__hostRequire` so disk-loaded app code can use Playwright etc. Built with `build-runtime-host.yml`, tagged `host-vX.Y.Z`.
  - **App layer** (`conxa-app/`, disk-resident at `~/.conxa/conxa-app/`): contains `server.js`, `run.js`, `resolver.js`, `resolve_adapter.js`, `recovery.js` and the rest. Obfuscated JS, independently updatable without reinstalling the host exe. `bootstrap.js` enforces `min_host` semver before loading. Built with `build-runtime-app.yml`, tagged `app-vX.Y.Z`. Versioned-directory rollback (via `version_manager.js`) on failed update. Studio sandbox (`sandbox/.conxa/`) mirrors this layout for local workflow tests.

MCP tools exposed by `runtime/server.js`: `execute_skill`, `execute_sequence`, `list_skills`, `get_skill_inputs`, `get_execution_status`, `cancel_execution`, `get_runtime_status`, plus the PROD-5 schedule trio `create_schedule` / `list_schedules` / `delete_schedule` (local-only schedules; see `docs/TRD.md` §4.8). There is no `refresh_skills` tool. Concurrency (RT-3, 2026-08-22): several runs may be active at once (separate chats, or several `execute_skill` calls in one chat) — see `runtime/app/run_registry.js` and `docs/TRD.md` §4.6. `execute_skill`/`execute_sequence` are admitted up to `CONXA_MAX_CONCURRENT_RUNS` (default 5); `cancel_execution` takes an optional `run_id`, required once more than one run is active. Two runs touching the SAME external platform (e.g. both hitting Render) still serialize against each other via `runtime/app/host_lock.js` — runtime-internal isolation alone doesn't protect the platform's own application layer from concurrent writes; runs on different platforms stay fully parallel. Since PROD-5 (2026-08-26) that rule also holds ACROSS engine processes (chat-host-spawned vs scheduler-daemon-spawned) through heartbeat-stamped lock files (`runtime/app/file_lock.js`, active whenever server.js passes `locksDir`). The standalone scheduler daemon (`runtime/app/scheduler_daemon.js`) fires scheduled skills with no chat app open; schedules are local-only (`scheduler_store.js`, encrypted inputs), managed by MCP tools or `conxa-runtime.exe schedule … / runner …` subcommands (dispatched by `host/cli_schedule.js`).

---

## Where to Look First

| Concern | Code path |
|---|---|
| Recorder event types | `conxa_compile/recorder/bridge.js` → `pipeline/` → `compiler/build.py` → `runtime/run.js` |
| IdentityBundle / signal compilation | `conxa_compile/compiler/identity_bundle.py`, `selector_grammar.py`, `stable_hash.py` |
| Selector scoring / anchor quality | `conxa_compile/compiler/selector_score.py`, `selector_filters.py` (anchor quality gates) |
| Runtime element resolution | `runtime/app/resolver.js` (pure, unit-testable) + `runtime/app/resolve_adapter.js` (Playwright adapter) |
| Runtime recovery cascade | `runtime/app/cascade.js` + `recovery.js` — Tier A (in-process, zero tokens) then Tier B (armed agent handoff). Canonical table: `docs/TRD.md` §10.1 |
| Assertions / outcome validation | `conxa_compile/compiler/validation_planner.py`; runtime `verifyAssertions()` in `run.js` |
| Skill package building | `conxa_compile/skill_package_builder.py` (data-only output, auth excluded) |
| LLM calls (compile side) | task clients in `conxa_compile/llm/` → `conxa_core.llm.get_router()` → cloud proxy |
| LLM provider pool (cloud) | `conxa-cloud/backend/app/llm/router.py` behind `POST /api/v1/llm/proxy/{text,vision}` |
| Frame / iframe handling | `docs/TRD.md` § "Iframe Pipeline"; `bridge.js`, `session.py`, `build.py`, `run.js` |
| Shared data models | `packages/conxa-core/conxa_core/models/` — SkillPackage, RecordedEvent, Workflow, SkillPack |
| Auth (Build Studio) | `conxa-builder/python/services/auth_service.py` — Clerk PKCE → OS keyring |
| Auth (Runtime) | `runtime/app/auth_manager.js` — per-company token in keytar; AES-256-GCM session |
| Auth (Cloud API) | `conxa-cloud/backend/app/api/security.py` — Clerk JWT via PyJWT + JWKS |
| Telemetry | `runtime/app/tracker.js` → `conxa-cloud/backend/app/api/tracking_routes.py` |
| Skill pack sync | `runtime/app/sync.js` ↔ `app/api/skillpack_update_routes.py` |
| Runtime two-layer bootstrap | `runtime/host/bootstrap.js` — min_host check, app-layer load, versioned-directory fallback |
| Host / app update manifests | `conxa-cloud/backend/app/api/updates_routes.py` (manifest_version 2; deps: `conxa-runtime`, `conxa-app`) |
| Studio sandbox for workflow tests | `conxa-builder/python/conxa_compile/conxa_runtime.py` — stages host exe + app layer under `sandbox/.conxa/` |
| CI execution gate | `runtime/test/e2e/gate_replay.js` + `runtime/test/gate-skill/` — real skill replay, **active** in both `build-runtime-host.yml` (vs. the freshly built exe) and `build-runtime-app.yml` (vs. the `MIN_HOST` exe). A red app-layer gate usually means `MIN_HOST` is stale, not that the gate is wrong |
| Frontend screens | `conxa-cloud/frontend/src/` — Dashboard, Skill Packages, Billing, Team, Settings |

---

## Deployment

**Cloud backend** runs on Render. Root directory: `conxa-cloud/backend`. `build.sh` installs `packages/conxa-core` then `requirements.txt`. `start.sh` runs `uvicorn app.main:app` (`init_db()` creates schema on startup). A `Dockerfile` exists (build context = repo root). `GET /readyz` gates deploys (DB ping); `GET /healthz` is liveness. With `SKILL_AUTH_REQUIRED=true` the app **refuses to start** unless `SKILL_DATABASE_URL`, Clerk issuer/JWKS, `CORS_ORIGINS`, Cashfree credentials, and at least one LLM provider key are set. No silent fallback to filesystem DB in production.

**Cloud frontend** runs on Vercel. Project root: `conxa-cloud/frontend`. Build: `npm run build`. The Next.js route handler `/api/v1/*` proxies to `API_ORIGIN`. Requires `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.

**Runtime** ships as two artifacts embedded in the NSIS installer:
- **Host exe** (`dist/runtime-win.exe`): built with `--no-bytecode` so the Playwright selector engine works. Contains only `bootstrap.js` + `_pkg_stubs.js`. Tagged `host-vX.Y.Z`. Installed to `~/.conxa/` on Windows.
- **App layer** (`conxa-app/`): obfuscated JS bundle (`server.js`, `run.js`, `resolver.js`, etc.). Tagged `app-vX.Y.Z`. Staged beside the host exe at `~/.conxa/conxa-app/`. Independently updatable via cloud; `bootstrap.js` enforces `min_host` semver before loading it, and `version_manager.js` rolls back to the previous versioned directory on failure.

Self-updates poll `/api/v1/updates/runtime-manifest` (manifest_version 2; deps keyed `conxa-runtime` + `conxa-app`). SHA-256 integrity required for both artifacts.

---

## Key Invariants

These are non-negotiable. Do not work around them.

- **Auth files never enter build output.** `auth/auth.json`, Playwright storageState, and credentials are local runtime state only. `skill_package_builder.py` enforces this — the check must remain.
- **Tier A recovery costs zero LLM tokens.** LLM fires at Tier B only. Do not introduce silent LLM fallbacks into compiled-selector or a11y resolution paths. `cascade.js` implements Tier A (exception ladder + a11y / re-hover / dialog-scope); the runtime escalates to Tier B (armed agent recovery) only after Tier A is exhausted. Internal ceiling numbers 1–4 still exist on `CONXA_MAX_RECOVERY_TIER` (Studio = 2, MCP = 4) — they are not the product names.
- **Iframe chain is preserved verbatim** from recording through compile and execution. Bounding boxes are page-level (offsets accumulated up the parent chain in `session.py`).
- **`frame_enter` / `frame_exit` steps get `no_recovery_block`.** These are navigation markers, not interactable elements. They are never retried.
- **All API routes live under `/api/v1`.** The frontend and runtime both depend on this prefix. Do not route anything else there. **Known exception (tracked in `TODO.md`, not accepted as permanent):** `tracking_routes.py`'s public telemetry-ingest endpoint currently lives at `/api/tracking/{company}/events`, not `/api/v1/tracking/...`. This was found during a 2026-07 documentation audit and needs a proper fix with compat handling for already-deployed runtimes — do not treat it as sanctioned, and do not add further routes outside `/api/v1` by analogy with it.
- **The cloud does not compile or execute.** Recording, compilation, skill package building, and skill execution are local-only. Keep them that way.
- **Host exe built `--no-bytecode`.** V8 bytecode (.jsc) masks the Node version and causes the Playwright selector engine to segfault in pkg-bundled binaries. Never re-enable bytecode for the host exe.
- **Resolver never blindly picks `candidate[0]`.** `resolver.js` requires the winning candidate's margin over the runner-up to clear `uniqueMargin` (default 0.15); otherwise it falls through to the next signal. Do not add shortcut paths that skip this gate.
- **LLM does not write selector strings on the primary compile path.** `IdentityBundle` + `selector_grammar.py` are the sole selector generators when a workflow is first compiled. LLM is retained for: per-step intent, relational vision anchors, recovery describe-then-match (Tier B), and the workflow intent graph. The one exception is the 1-click fix API (`compiler/patch.py::_regenerate_compiled_selectors`, via `llm/selector_regeneration.py`), which re-runs LLM-assisted selector generation against the original DOM snapshot when a user manually re-targets a step's element in the editor — this is a narrow, user-initiated re-compile path, not part of the primary compiler.
- **App-layer min_host is enforced at load time.** `bootstrap.js` reads `version.json` from `conxa-app/` and refuses to load if `min_host` > current host semver. Do not bypass this check when bumping the app layer.

---

## Maintaining the Docs

The `docs/` files are living documentation. After making significant changes to the codebase, update the relevant doc so it stays accurate. A doc that drifts from the code is worse than no doc.

### Which doc to update after which changes

| Change type | Update |
|---|---|
| Architecture change — new system, new component, new communication path | `docs/TRD.md` |
| Auth flow change — new token type, new validation step, new storage | `docs/TRD.md` |
| New or changed API endpoint | `docs/TRD.md`, `docs/Backend-Schema.md` |
| Data model change — new field, new model, new KV namespace | `docs/Backend-Schema.md` |
| New telemetry event code | `docs/Backend-Schema.md` |
| Recovery cascade change — new tier, changed tier order or cost | `docs/TRD.md`, `docs/App-Flow.md` |
| User flow change — new screen, new step in an existing flow | `docs/App-Flow.md` |
| New screen or significant screen redesign | `docs/UI-UX-Brief.md` |
| Engineering task completed from the roadmap | `docs/Implementation-Plan.md` (mark done or update status) |
| New gap or tech debt identified | `docs/Implementation-Plan.md` |

### What does NOT require a doc update

- Bug fixes that do not change observable behavior or data contracts.
- Internal refactors that keep the same API surface and data models.
- Configuration changes, dependency version bumps.
- Test additions.

When in doubt, update the doc. A stale sentence in the TRD costs future engineers hours.

### FIX.md rotation

Keep appending to `FIX.md` after every prompt as usual. When `FIX.md` crosses a calendar-month boundary, or exceeds ~800 lines before one does, rotate the completed portion into `docs/archive/fix-log/FIX-<YYYY-MM>.md`, add a row to `docs/archive/fix-log/INDEX.md`, and leave only the current entries live in `FIX.md`.

### TODO.md

`TODO.md` at the repo root is the single prioritized backlog spanning documentation, architecture, and every subsystem. When you complete an item from it, **move it to [`Done.md`](Done.md)** — cut the whole entry out of `TODO.md` (leave nothing struck-through behind) and file it in `Done.md` under its area section (the ID prefix: BUILD, EXEC, CLOUD, RT, …) in ID order, keeping its ID and title and adding a `**Resolved:** YYYY-MM-DD` line plus one line on what fixed it; then add its number to the summary table at the top of `Done.md` and bump that area's count. Update any `TODO.md` cross-references to it ("depends on X") to point at `Done.md`. When you discover new, still-open work during a task, add it to `TODO.md` rather than leaving it undocumented.

### PRD update policy

**Do not edit `docs/PRD.md` for individual features, bug fixes, or incremental improvements.**

`docs/PRD.md` is a strategic document. It reflects the company's vision, product positioning, competitive analysis, and multi-year roadmap. It should only change when something fundamentally shifts at the company level:

- A new target market or customer segment is adopted.
- The business model changes (e.g., from per-skill-package to platform licensing).
- The distribution model changes significantly (e.g., moving beyond MCP).
- The core value proposition shifts (e.g., adding a cloud execution tier).
- A new phase is added to the roadmap after completing a major milestone.

For everything else — adding a feature, fixing a flow, shipping a phase — update the technical docs (`TRD.md`, `Backend-Schema.md`, `App-Flow.md`, `Implementation-Plan.md`) and leave the PRD alone.

After every prompt update the FIX.md file with a summary of the changes made, including any new features, bug fixes, or improvements. This will help keep track of the evolution of the codebase and provide context for future developers. But it should be in easy language, not technical. The goal is to make it easy for anyone to understand what has changed and why.