# Conxa

Show it once. It runs on your computer, the same way, every time.

Conxa learns a browser task by watching a person do it once, then does it the same way on that person's own computer. Companies use it to automate their own repetitive browser work.

```
Author's computer            Conxa Cloud                  Staff computers
─────────────────            ───────────                  ───────────────
Conxa app                →   Render + Vercel          →   Conxa app
Record + build locally       Approve / release / sync     Run locally, no AI
                             Audit / bill / AI proxy
```

- **Conxa app** (code name Build Studio): Electron + React with a Python backend. One app for everyone: people build workflows in it and run them by button, form, spreadsheet, chat or schedule.
- **Conxa Cloud**: FastAPI + Next.js. Sign-in, approval, sync, audit, billing and the AI proxy. It never records, builds or runs a workflow.
- **Runtime**: the Node engine the app drives in the background. It runs the steps, checks each result and stops rather than guess.

---

## Repository Layout

```
packages/conxa-core/        Shared Python foundation — pip package `conxa_core`
                            Installed by BOTH the cloud backend and the Build Studio

conxa-builder/              The Conxa app (Windows; Mac built, not tested on a real Mac)
  electron/                 Electron shell (main.js, preload.js, React + Vite renderer)
  python/                   Python stdio backend (spawned by Electron over JSON-RPC)
    conxa_compile/          Full local pipeline: recorder → pipeline → compiler → editor

conxa-cloud/                Cloud SaaS — coordination only, no recording or execution
  backend/                  FastAPI (Render) — LLM proxy, auth, billing, skill hosting
  frontend/                 Next.js 16 dashboard (Vercel) — public site and admin dashboard

runtime/                    Node engine the app drives over stdio

docs/                       Authoritative documentation — read before changing anything
data/                       Runtime state: sessions, workflows, skills, cache, chromium
```

---

## Documentation

Read the relevant doc before making non-trivial changes — the code is downstream of these.

[`docs/README.md`](docs/README.md) is the map. The main ones:

| Document | What it covers |
|---|---|
| [`docs/PRD.md`](docs/PRD.md) | What Conxa is, who pays, why |
| [`docs/TRD.md`](docs/TRD.md) | How every part works (index of `docs/trd/`) |
| [`docs/Backend-Schema.md`](docs/Backend-Schema.md) | Data models, API contracts, KV namespaces (index of `docs/schema/`) |
| [`docs/App-Flow.md`](docs/App-Flow.md) | End-to-end flows |
| [`docs/UI-UX-Brief.md`](docs/UI-UX-Brief.md) | Every screen |
| [`docs/Security.md`](docs/Security.md) | Security gaps |
| [`SHIP-GUIDE.md`](SHIP-GUIDE.md) | Shipping a release |
| [`TODO.md`](TODO.md) | The backlog |

New to the codebase? Start with `docs/trd/01-overview.md`.

---

## Getting Started

### Prerequisites

- Python 3.10+, pip
- Node.js 18+, npm
- Windows 10/11 x64 (Build Studio only; cloud backend and runtime run cross-platform)

### Cloud backend

```bash
# Install shared foundation first (editable for dev), then cloud deps
pip install -e packages/conxa-core
cd conxa-cloud/backend && pip install -r requirements.txt

# Run the API server
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Tests — run from conxa-cloud/
cd .. && pytest -q tests
```

### Cloud frontend

```bash
cd conxa-cloud/frontend
npm install
npm run dev       # local dev server
npm run lint
npm run build     # production build (Vercel)
```

### Build Studio (Windows)

```bash
# 1. Install shared foundation and pipeline deps
pip install -e packages/conxa-core
cd conxa-builder/python && pip install -r requirements.txt && python -m playwright install chromium

# 2. Install Electron shell deps
cd ../electron && npm install

# 3. Run in development (starts Vite renderer + Electron; Electron spawns the Python backend)
npm run dev
```

### Runtime

```bash
cd runtime
npm install
npm start                  # stdio mode, as the app starts it
npm run build:win          # → dist/runtime-win.exe
npm run build:mac          # → dist/runtime-mac
```

### Configuration

All backend settings use the `SKILL_` prefix — see `packages/conxa-core/conxa_core/config.py`. LLM provider keys feed the multi-provider pool (Groq, Google AI Studio, NVIDIA NIM by default) — see `conxa-cloud/backend/ROUTER_SETUP.md`.

### Dev / Prod environment isolation

A single switch, **`CONXA_ENV`** (`dev` | `prod`), selects one of two fully isolated
stacks so Development and Production coexist on one machine with zero interference:

| | Dev lane | Prod lane |
|---|---|---|
| Env file | `.env.dev` (copy from `.env.dev.example`) | `.env.prod` |
| Runtime tree | `~/.conxa-dev` | `~/.conxa` |
| Studio state | `~/.conxa-dev` | `~/.conxa` |
| Cloud | `127.0.0.1:8000` (or `dev-apis.conxa.in`) | `apis.conxa.in` |
| Update channel | `dev` | `stable` |
| Billing | Cashfree `TEST` | Cashfree `PROD` |

Use the launcher (the one switch a human touches):

```bash
./scripts/conxa.sh dev studio      # or: make dev-studio
./scripts/conxa.sh dev backend     #     make dev-backend
./scripts/conxa.sh prod backend    #     make prod-backend
```

```powershell
.\scripts\conxa.ps1 dev studio      # Windows
```

A clean release tag builds in CI and goes straight to `stable`; see `SHIP-GUIDE.md`.
Full design: `docs/TRD.md` §20.

### Local Runtime workflow for Build Studio's "Test Skill" (Dev vs Prod)

Dev uses the **exact same code path** as Production for resolving and staging the runtime
(`resolve_runtime_dir()` + `ensure_test_sandbox()` in
`conxa-builder/python/conxa_compile/conxa_runtime.py` don't branch on Dev vs Prod at all) — the
only difference is where the bits under `deps/conxa-runtime/` and `deps/conxa-app/` came from: a
real download in Production, or a local build in Dev. One-time setup, then a rebuild after every
Runtime/App edit:

```powershell
.\scripts\conxa.ps1 dev env               # or any `dev` target — sets up path roots (see above)
.\scripts\build-runtime-local.ps1          # builds the host exe (mirrors build-runtime-host.yml)
.\scripts\build-app-local.ps1              # builds the obfuscated app layer (mirrors build-runtime-app.yml)
.\scripts\dev-studio.ps1                   # launch Build Studio Dev — Test Skill uses both immediately
```

Both scripts write straight into `<CONXA_STUDIO_HOME>\deps\conxa-runtime\<version>\` and
`...\deps\conxa-app\<version>\` — the identical location and shape a real download lands in. Test
Skill then stages that into `sandbox\.conxa\` exactly as it would for a customer, same code,
same `current` junction. Dev/Prod isolation comes entirely from `CONXA_STUDIO_HOME` pointing at
separate trees (`~/.conxa-dev` vs `~/.conxa`), not from any special-casing.
Each build script deletes any other version already in its `deps/` folder first, so there's always
exactly one — deterministic, and it won't quietly compete with a real download that also lands
there.

- Edited `bootstrap.js`, `version_manager.js`, `env.js` (statically bundled into the exe)? Run
  `build-runtime-local.ps1`.
- Edited `server.js`, `run.js`, `resolver.js`, `recovery.js`, or any other file loaded from disk
  at runtime? Run `build-app-local.ps1`. (It also ships an obfuscated copy of `bootstrap.js`,
  matching `build-runtime-app.yml`'s file list exactly, but that copy is never actually loaded —
  the pkg-baked one inside the exe is what runs.)

Either script alone is enough — Test Skill immediately uses the newly built piece, with the other
piece unchanged, no full rebuild needed. **Prod is completely separate**: a packaged Build Studio
install never runs these scripts — its `deps/` folders are only ever populated by real downloads.

### Dev convenience scripts

| Script | Does |
|---|---|
| `.\scripts\dev-studio.ps1` | Launch Build Studio in Dev mode (thin wrapper for `conxa.ps1 dev studio`). |
| `.\scripts\build-runtime-local.ps1` | Build the host exe locally (mirrors `build-runtime-host.yml`) and write it to `dev-runtime\`. Run after editing `bootstrap.js` or anything else statically bundled into the exe. |
| `.\scripts\build-app-local.ps1` | Build the obfuscated app layer locally (mirrors `build-runtime-app.yml`) and write it to `dev-runtime\conxa-app\<version>\` + flip `current`. Run after editing `server.js`, `run.js`, or any other disk-loaded file. |

---

## Architecture

### Record → Compile → Package

```
bridge.js (injected into every frame)
  ↓
recorder/session.py          Playwright sink; accumulates iframe offsets
  ↓  events.jsonl + screenshots + DOM snapshots
pipeline/run.py              normalise / dedupe / enrich
  ↓
compiler/build.py            compile_skill_package():
    • ElementFingerprint     role / tag / text / aria / data-testid / anchors
    • Assertion[]            url_pattern, selector_present, text_match, …
    • RecoveryBlock          anchor signals + fallback selectors
    • structural_fingerprint drift baseline for version detection
  ↓
skill_package_builder.py     data-only skill package (auth files never included)
```

### Runtime — Self-Healing Recovery Cascade

For every step, Tier A (in-process, zero tokens) runs first; Tier B asks a model and is off by default — see `docs/TRD.md` §11.1 for the authoritative table.

The engine's tools: `docs/TRD.md` §4.

---

## Deployment

### Cloud backend (Render)

Root directory: `conxa-cloud/backend`. `build.sh` installs `packages/conxa-core` then `requirements.txt`; `start.sh` runs `uvicorn app.main:app`. `GET /readyz` gates deploys (DB ping); `GET /healthz` is liveness.

With `SKILL_AUTH_REQUIRED=true` the backend **refuses to start** unless `SKILL_DATABASE_URL`, Clerk issuer/JWKS, `SKILL_CORS_ORIGINS`, Cashfree credentials, and at least one LLM provider key are set. No silent fallback to filesystem DB in production.

### Cloud frontend (Vercel)

Project root: `conxa-cloud/frontend`. Requires `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `API_ORIGIN`, and `CONXA_API_PROXY_SECRET` (must match backend `SKILL_API_PROXY_SHARED_SECRET`).

### Build Studio (`.exe`) — tag `studio-v*`

Tagged `studio-v*` push triggers `build-studio.yml`: builds `conxa-core` as a wheel → PyInstaller bundles the Python backend → electron-builder wraps into NSIS installer → uploaded to GitHub Releases.

### Runtime host (`.exe`) — tag `host-v*`

Tagged `host-v*` push triggers `build-runtime-host.yml`: `@yao-pkg/pkg` bundles `runtime/server.js` into `conxa-runtime.exe` and compiles `keytar.node` against the exact Node ABI. The `host_version` is baked into `package.json` at build time. Push this tag **rarely** — only when `server.js` itself changes, the Node/pkg version bumps, or `keytar` needs a recompile.

### Runtime app layer (`.zip`) — tag `app-v*`

Tagged `app-v*` push triggers `build-runtime-app.yml`: obfuscates the business-logic JS files (`run.js`, `sync.js`, `tracker.js`, `auth_manager.js`, etc.) and zips them as `conxa-app/`. This zip ships separately from the host exe and is installed to `~/.conxa/conxa-app/` — the exe loads it from disk at runtime, so you can update logic without rebuilding the binary. Push this tag **frequently** — any time you change runtime behaviour that isn't in `server.js`.

### When to push what

| Changed files | What to ship |
|---|---|
| `conxa-cloud/backend/` | Push to Render (cloud host) |
| `conxa-cloud/frontend/` | Push to Vercel (auto-deploys on merge to `main`) |
| `runtime/server.js` | Tag `host-v*` (rebuilds the pkg binary + keytar) |
| `runtime/run.js`, `sync.js`, `tracker.js`, `auth_manager.js`, etc. | Tag `app-v*` (rebuilds obfuscated app layer only) |
| `conxa-builder/` (Electron shell, Python backend, compiler) | Tag `studio-v*` |
| `packages/conxa-core/` — models, config, db, llm | Push to Render **and** tag `studio-v*` |
| `packages/conxa-core/` — skill package builder | Tag `studio-v*` only |

> **Rule of thumb:** code that runs on the *customer's machine* → runtime tags (`host-v*` or `app-v*`). The Conxa app itself → `studio-v*`. Code the *Render API* executes → push to Render. `conxa-core` is shared — check which consumers you actually changed.

---

## Key Invariants

These are non-negotiable.

- **Auth files never enter build output.** `auth/auth.json`, Playwright storageState, and credentials are local runtime state only. `skill_package_builder.py` enforces this.
- **Tier A recovery costs zero LLM tokens.** LLM fires at Tier B only. No silent LLM fallbacks in compiled-selector or a11y paths.
- **Iframe chain is preserved verbatim** from recording through compile through execution. Bounding boxes are page-level (offsets accumulated up the parent chain).
- **`frame_enter` / `frame_exit` steps get `no_recovery_block`.** Never retried.
- **All API routes live under `/api/v1`.** The frontend and runtime both depend on this prefix. One known exception is tracked in `TODO.md` — see `CLAUDE.md`'s Key Invariants for detail.
- **The cloud does not compile or execute.** Recording, compilation, and skill execution are local-only.

Full invariant list (10 total, including resolver/selector/host-build rules): `CLAUDE.md` → "Key Invariants".
