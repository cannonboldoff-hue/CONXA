# 20. Deployment

## 20.1 Dev/Prod Isolation

One switch, **`CONXA_ENV`** (`dev` | `prod`), selects two fully isolated stacks that coexist on one machine.

- **Python** (cloud + Studio backend): `conxa_core.config.active_environment()` loads `.env.{dev,prod}` (`env_files()`), sets `settings.environment`, and refuses a `prod` process with auth off. `state_base_dir()` honors `CONXA_STUDIO_HOME`. Defaults to **dev** (the risk on a workstation is touching prod).
- **Runtime** (`runtime/app/env.js`, bundled into the host and applied first in `bootstrap.js`): normalizes `CONXA_DIR`, `CONXA_DATA_DIR`, `CONXA_APP_DIR`, `CONXA_UPDATE_CHANNEL`, `CONXA_API_URL`. Defaults to **prod** (a shipped install without `CONXA_ENV` must keep `~/.conxa` and `stable`).
- **Studio** (`conxa-builder/electron/env.js`): injects cloud, Clerk, and `CONXA_STUDIO_HOME` into the backend. Shipped default is prod.

| Concern | Dev | Prod | Lever |
|---|---|---|---|
| Env file | `.env.dev` | `.env.prod` | `CONXA_ENV` |
| Runtime install/data | `~/.conxa-dev` / `Conxa-Dev` | `~/.conxa` / `Conxa` | `CONXA_DIR`, `CONXA_DATA_DIR` |
| Studio state | `~/.conxa-dev` | `~/.conxa` | `CONXA_STUDIO_HOME` |
| Cloud API | `127.0.0.1:8000` | `apis.conxa.in` | `CONXA_CLOUD_API`, `CONXA_API_URL` |
| Update channel | `dev` | `stable` | `CONXA_UPDATE_CHANNEL` → `?channel=` |
| Billing | Cashfree `TEST` | Cashfree `PROD` | `CASHFREE_ENV` |

- **Operator switch:** `scripts/conxa.sh <dev|prod> <backend|frontend|studio|runtime>` (`conxa.ps1`; `make dev-*`/`prod-*`).
- **`pack.json` URLs** (`sync_endpoint`, `tracking_url`) are frozen at publish from the cloud's `SKILL_API_BASE_URL`, so a dev computer never calls prod. The dev start scripts (`conxa.ps1`/`conxa.sh` dev, `e2e-up.ps1`) set `SKILL_API_BASE_URL` to the local backend, and `.env.<env>` beats `.env` (`config.py` loads the lane's own file first), so a developer `.env` pointing at production cannot hand out the production address in dev.
- **Releases go straight to stable:** a clean `app-vX.Y.Z`/`host-vX.Y.Z` tag builds in CI and posts to the prod cloud's stable channel (`CLOUD_API_URL`/`CLOUD_ADMIN_TOKEN`) via `POST /api/v1/admin/component-versions/{component}`. There's no hosted dev cloud and no promotion workflow; `?channel=dev` exists only for a local runtime pointed at a local backend. The cloud re-signs the manifest on every publish. Details: `SHIP-GUIDE.md`.

## 20.2 CI Gates

- `build-runtime-host.yml` (tag `host-vX.Y.Z`): Windows and both Mac chips. Checks `host-manifest.json` (`check_host_manifest.js`), runs the unit suite, builds with `--no-bytecode`, then runs the execution gate (`runtime/test/e2e/gate_replay.js` + `runtime/test/gate-skill/`) against the fresh binary and `test/e2e/golden_path.js`.
- `build-runtime-app.yml` (tag `app-vX.Y.Z`): guards (`check_app_layer_files.js`, `check_recovery_purity.js` so Tier A stays zero-token, `check_page_eval_seam.js`), obfuscates the app layer (`page_scripts.js` with mangling only, §4.1), runs the gate against the declared `MIN_HOST` exe **before** zip/release/publish. A red gate usually means `MIN_HOST` is stale.
- `build-studio.yml` (tag `studio-vX.Y.Z`): Python and renderer tests, then the desktop app. A tag builds Windows (`.exe`); Mac (dmg and zip) is added to the release by a manual run.

## 20.3 Cloud Backend (Render)

```
Root:          conxa-cloud/backend/   (Dockerfile also available; context = repo root)
Build:         ./build.sh   → pip install ../../packages/conxa-core && pip install -r requirements.txt
Start:         ./start.sh   → uvicorn app.main:app --host 0.0.0.0 --port $PORT  (init_db() on startup)
Health check:  GET /healthz (render.yaml)
Readiness:     GET /readyz  (DB ping)
```

With `SKILL_AUTH_REQUIRED=true`, `app/main.py::_validate_production_config` refuses to boot unless these are set: `SKILL_DATABASE_URL`, `SKILL_CLERK_ISSUER`, `SKILL_CLERK_JWKS_URL`, `SKILL_CORS_ORIGINS`, `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_OFFICE_PLAN_ID`, `CASHFREE_COMPANY_PLAN_ID`, `CASHFREE_BUSINESS_PLAN_ID`, `SKILL_API_BASE_URL`, `SKILL_TRACKING_HMAC_SECRET`, `CONXA_MANIFEST_SIGNING_KEY`, `LLM_VIDEO_API_KEY`, and at least one `*_API_KEYS`. (Without the manifest key the manifest is served unsigned, every runtime discards it, and self-updates stop silently.)

**Optional** (the feature is off or refused when unset):
- `LLM_ENTERPRISE_API_KEYS` and its model variables: the Enterprise pool (§14.2); unset, Enterprise uses `standard`.
- `SKILL_BYOK_ENCRYPTION_KEY`: saving a company AI key refuses with `key_storage_not_configured`.
- `SKILL_RESEND_API_KEY`: no sign-in link or alert emails. With `SKILL_BUG_REPORT_TO_EMAIL` unset too, bug reports return `503 bug_reports_not_configured`. Resend is used because Render's free plan blocks SMTP.
- `CONXA_ADMIN_TOKEN`: unset, CI cannot publish component versions (503).
- `SKILL_API_PROXY_SHARED_SECRET`: the website proxy's identity headers (§3.3).
- `SKILL_STUDIO_SYNC_ENABLED`: workspace sync (§17.6).

The service runs on Render's free plan (ephemeral disk, §5.8). 

## 20.4 Cloud Frontend (Vercel)

Root `conxa-cloud/frontend/`, `npm run build`. The route handler `/api/v1/*` proxies to `API_ORIGIN`. Env: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `API_ORIGIN`, `CONXA_API_PROXY_SECRET`.

## 20.5 Desktop Apps

- **Build Studio:** `electron-builder` + NSIS `.exe`, shipping Electron, the PyInstaller backend (`dist/backend/`, bundles `conxa_core` + `conxa_compile`) and the runtime host (`resources/host/<version>/`, fetched by `scripts/fetch-host.js` at build). Chromium and the app layer are fetched at first launch (§2.4). Auto-updates via electron-updater from `/api/v1/updates/studio/latest.yml`.
- Auth and updater details: `docs/Auth-and-Updater.md`.

## 20.6 Runtime (each computer)

The runtime host comes with the Conxa app and updates only with it; the app downloads the app layer (§2.4) and keeps it current, with the runtime's own self-update off (§5.7). Per user, no admin rights. Layout: §4.5. Mac: §19.
