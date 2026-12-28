# 3. Conxa Cloud

## 3.1 Architecture

```
Vercel (frontend)                    Render (backend)
Next.js 16, conxa-cloud/frontend/    FastAPI + uvicorn, conxa-cloud/backend/
  (marketing)/  public site            app/main.py, app/api/, app/services/
  (protected)/  dashboard              app/llm/router.py
  sign-in/      Clerk                  PostgreSQL (SKILL_DATABASE_URL)
  api/v1/[...]  proxy → API_ORIGIN
```

## 3.2 API Routes

Everything is under `/api/v1/` except `/`, `/healthz`, `/readyz` and the telemetry alias in §3.3. `{gen}` is the endpoint generation (`v1`, `v2`). Contracts: [`docs/Backend-Schema.md`](../Backend-Schema.md) §5 and §11.

**Who may call.** *Admin* = the dashboard, with an admin role (`rbac.require_admin`); a token with a `client_id` (the desktop app) is never admin. *Signed in* = any member; group permissions are then checked by `services/access.py`. *Computer* = the per-person machine token from `POST /computer-sign-in`.

| File | Routes | Who |
|---|---|---|
| `main.py` | `GET /healthz`, `/readyz` (database ping, Render's deploy gate) | Public |
| `updates_routes.py` | `GET /manifest.json` (signed engine manifest, §5.7); `GET /updates/{deps-manifest,studio-manifest,studio/latest.yml,studio/latest-mac.yml,artifact/{tag}/{filename}}`; the two old `conxa-*-manifest` shims | Public |
| | `POST /admin/component-versions/{component}` (CI writes a version, the manifest is signed again) | `CONXA_ADMIN_TOKEN` |
| `llm_proxy_routes.py` | `POST /llm/proxy/{text,vision}` (+ `/stream`), `POST /llm/proxy/decide`, `GET /llm/proxy/usage` (§13) | Signed in |
| `video_routes.py` | `POST /video/analyze`, `GET /video/analyze/{job_id}` | Signed in |
| `ai_settings_routes.py` | `GET /workspace/ai`, `PUT /workspace/ai/{job}`, `GET·PUT /workspace/ai/alerts` (§13.9) | Admin |
| | `GET /workspace/ai/computer`, `POST /workspace/ai/gateway-ticket`, `POST /audit/ai-jobs` | Signed in |
| | `POST /ai-gateway/verify` (the signed ticket is the proof) | Public |
| `entitlement_routes.py` | `GET /entitlements/current`, `GET /usage/me`, `GET /usage/compiles[/{id}]`, `POST /usage/compile/{reserve,commit,release,refund}` (§13.4, §13.5) | Signed in |
| | `GET /usage/breakdown`, `POST /entitlements/admin/billing` | Admin |
| `cashfree_routes.py` | `GET /subscriptions/plans`; `POST /subscriptions/{create,verify,cancel}`; `GET /subscriptions/addons`, `POST /subscriptions/addons/subscribe`; `POST /subscriptions/webhooks/cashfree` (signature checked, fails closed) (§3.5) | Plans and webhook public; the rest admin |
| `publish_routes.py` | `POST /workflows/{gen}/skill-packs/upload` (submit a version), `GET …/skill-packs/versions`, unversioned `POST /workflows/publish` (§3.3) | Signed in, `submit` on the group |
| | `GET /workflows/generations`; `POST /admin/workflows/generations` | Public; `CONXA_ADMIN_TOKEN` |
| `release_routes.py` | `…/{gen}/releases/preview`, `…/events`, `…/{version}[/diff]`, `…/{version}/withdraw`, `…/groups`, `…/deployments` (§5.5) | Signed in |
| | `…/releases/{version}/{release,reject,rollback}`, `…/skills/{archive,unarchive}`, `PUT …/groups/{group_id}` | Admin |
| `ai_fix_routes.py` | `POST /workflows/{gen}/{ai-fixes,popup-answers,skippable-steps,learned-steps}`: each becomes a version that waits for the admin (§13.14a) | Signed in |
| `skillpack_update_routes.py` | `GET /workflows/{gen}/{workspace_id}/skill-packs/delta` and its unversioned twin (§5.6); `POST …/skill-packs/{slug}/artifacts` (§10.2) | Computer |
| | `POST /telemetry/runtime-start`; `GET /telemetry/runtimes`; `POST /telemetry/runtimes/revoke` (§13.8) | Public; signed in; admin |
| `tracking_routes.py` | `POST /workflows/{gen}/{workspace_id}/tracking/events` and its older aliases (§12) | Tracking token |
| | `GET /tracking/{companies,diagnostics,dashboard,activity,roi-assumptions}`, `/tracking/workflows/{company}/{slug}`, `/tracking/{ws}/runs[/{run_id}]`; `PUT /tracking/roi-assumptions`, `/tracking/drift`, `/tracking/{ws}/reconcile`, `/tracking/{ws}/policy` | Signed in; writes, drift and reconcile admin |
| `people_routes.py` | `/people…` (invite, make or remove admin, revoke, reinvite, reassign, devices), `/groups/{id}/access…`, `PUT /access/settings` (§16.1) | Admin |
| | `POST /computer-sign-in` (§16.5) | Signed in |
| `approval_routes.py` | `GET /approvals`; `GET /groups/{id}/delete-impact`, `DELETE /groups/{id}`, `POST /groups/{id}/restore`; `GET /me/submissions` (§16.3) | Admin; own submissions signed in |
| `admin_routes.py` | `POST /onboarding`, `POST /groups`, `PATCH /groups/{id}`, `GET /computers`, `POST /computers/{id}/sign-out`, `/fixes…`, `/dashboard/{fleet,attention}`, `/groups/summary`, `/impact` (§16.7) | Admin |
| `workflow_routes.py` | `GET /workflows`, `/workflows/skill-packs[/current]`, `/workflows/name-check`, `/workflows/{id}` | Signed in |
| | `POST /workflows`, `GET /workflows/summary`, `GET /workflows/{skill}/runs`, `DELETE /workflows/{id}` | Admin |
| `studio_sync_routes.py` | `/studio-sync/{status,manifest,files…,bundles…}`; `GET·PUT /access/storage`, `POST /access/storage/test` (§16.6) | Signed in; storage admin |
| `group_apps_routes.py`, `app_graph_routes.py`, `events_routes.py`, `bug_report_routes.py` | Group app list (§16.8), app maps (§11.5), audit events from the app (§13.10), "Report a bug" | Signed in |
| `notices_routes.py`, `legal_routes.py`, `product_routes.py` | Admin bell; terms acceptance (§5.2); `GET /me`, `/dashboard`, `/usage`, `/billing/subscription`, `/audit-events` | Mixed; `/audit-events` and the bell admin |

There are no installer routes.

## 3.3 Permanent Back-Compat Surfaces

Kept forever: each is depended on by a shipped artifact (a `pack.json` baked at install time, a Studio release in the field, or client error parsing) that can't be migrated. Code sites carrying one point here.

| Surface | Depended on by | Removable when |
|---|---|---|
| Bare `POST /api/tracking/{workspace_id}/events` | Computers whose `pack.json.tracking.tracking_url` predates the versioned route | Never, practically |
| Unversioned `POST /api/v1/workflows/publish` | Pre-generation Studio builds | Never, practically |
| Unversioned `GET /api/v1/skill-packs/{workspace_id}/delta` | Installed `pack.json` URLs | Never, practically |
| `updates/conxa-{runtime,app}-manifest` shims | Runtimes not yet on the unified manifest | All runtimes migrated (self-reinforcing) |
| `human_edit_tokens` dual-emitted beside `ai_usage_credits` | Studio builds reading the old key from `/entitlements/current` | No such build remains (TODO.md) |
| `saas.py` static-secret proxy-identity path (no replay protection) | The website's older server-to-server calls | The website only sends the signed form |

One hazard: several routers share the bare `/workflows` prefix, so `include_router` order in `main.py` matters (see the comment above those calls).

## 3.4 Request Middleware & Principal

`app/api/security.py::ProductionRequestMiddleware`:

1. Attaches a request ID.
2. Enforces body limits (`_body_limit_for_path`): 1 MB in general; larger for publish and skill-pack uploads, bug reports (35 MB), one studio-sync file (12 MB), video analysis and vision calls. A new upload route that is missing from that function silently gets 1 MB.
3. With `SKILL_AUTH_REQUIRED=true`, verifies `Authorization: Bearer` against Clerk JWKS (or the CI admin token) and sets `request.state.auth`.
4. Public bypass (`PUBLIC_PATHS` and the lists below it): health, update manifests, the engine's start-up ping, telemetry ingest, delta GETs, the Cashfree webhook and the AI gateway check. Versioned runtime routes under `/api/v1/workflows/{gen}/{workspace_id}/…` are exempted **by suffix** (`/skill-packs/delta`, `/tracking/events`, `/artifacts`), because exempting the `/api/v1/workflows/` prefix would open the dashboard routes. Each exempt route checks its own token.

`app/services/saas.py::Principal` (frozen dataclass): `user_id`, `workspace_id` (Clerk `org_id` or `personal_<user_id>`), `workspace_slug`, `workspace_name`, `role` (`owner|admin|member`), `email`, `name`, `auth_provider` (`clerk|local`), `identity_source`, and `client` (`dashboard`, `studio` or `unknown`, from the verified token, never from a header). Local dev (`SKILL_AUTH_REQUIRED=false`) uses a synthetic principal.

`_normalize_org_role` strips Clerk's `org:` prefix and lowercases. A user with no active org is in their own personal workspace and normalizes to **`owner`** (defaulting to `basic_member` locked solo users out of every `require_admin` route). Both identity paths pass `personal_workspace=not org_id`; covered by `tests/test_llm_proxy_and_publish.py`.

## 3.5 Billing

Cashfree (`app/api/cashfree_routes.py`, mounted at `/api/v1/subscriptions`).

- **Subscriptions:** `POST /create` calls Cashfree's `/pg/subscriptions` API (version 2025-01-01) and returns a session the website opens with Cashfree's browser script. Workspace↔subscription↔tier mapping lives in `cashfree_sub_workspace` KV, because Cashfree does not know the workspace. `POST /verify` resolves the tier from `plan_details.plan_id`. Activation/charge webhooks persist `current_period_end`, so paid usage windows reset on the payment date.
- **Add-ons** are separate Cashfree subscriptions (`POST /addons/subscribe`), recorded in `billing["addons"][sub_ref] = {addon, status}` by `verify_subscription` and the webhook; they never change `plan` or its own subscription. Bundles (`addon_small/medium/large`: +5/+15/+50 computers, +20/+60/+150 builds, +2M/+6M/+15M AI tokens) add to the limits only on a paid plan. `privacy` sets `data_privacy` on Office and Company (Business and Enterprise include it; nothing consumes it yet). Plan ids: one env var per product and interval (`CASHFREE_COMPANY_PLAN_ID`, `CASHFREE_ADDON_*_PLAN_ID`, `CASHFREE_PRIVACY_*PLAN_ID`). The old one-time packs and `credit_wallet` balances still spend down.

Prices and the reasons behind them: `docs/cost_model.md`. Contracts: `docs/Backend-Schema.md` §5.4.
