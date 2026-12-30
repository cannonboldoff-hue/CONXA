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

Everything is under `/api/v1/` except `/`, `/health`, `/healthz` and `/readyz`. `{gen}` is the endpoint generation (`v1`, `v2`). Contracts: [`docs/Backend-Schema.md`](../Backend-Schema.md) §5 and §11.

**Who may call.**
- *Public*: no sign-in (some check their own token or signature).
- *Signed in*: any signed-in person. Finer checks are named per row.
- *Builder*: a person with build access, or an admin. Group permissions come from `services/access.py`.
- *Admin*: the dashboard with an admin role (`rbac.require_admin`). A token with a `client_id` (the desktop app) is never admin.
- *Computer*: the per-person machine token from `POST /computer-sign-in`.

| File | Routes | Who |
|---|---|---|
| `main.py` | `GET /`, `/health`, `/api/v1/health`, `/healthz` (Render's health check), `/readyz` (database ping) | Public |
| `updates_routes.py` | `GET /manifest.json` (signed engine manifest, §5.7); `GET /updates/{deps-manifest,studio-manifest,studio/latest.yml,studio/latest-mac.yml,artifact/{tag}/{filename}}`; `GET /updates/{conxa-runtime,conxa-app}-manifest` (§3.3) | Public |
| | `POST /admin/component-versions/{component}` (CI writes a version, the manifest is signed again) | `CONXA_ADMIN_TOKEN` |
| `llm_proxy_routes.py` | `POST /llm/proxy/{text,vision}` (+ `/stream`), `POST /llm/proxy/decide` (501 with no key), `GET /llm/proxy/usage` (§14) | Signed in, from the Conxa app (`X-Conxa-Client`, else `403 proxy_requires_known_client`). Building calls need Builder; running calls need the run permission |
| `video_routes.py` | `POST /video/analyze`, `GET /video/analyze/{job_id}` | Signed in, from the Conxa app |
| `ai_settings_routes.py` | `GET /workspace/ai`, `PUT /workspace/ai/{job}`, `GET·PUT /workspace/ai/alerts` (§14.9) | Admin |
| | `GET /workspace/ai/computer`, `POST /workspace/ai/gateway-ticket` | Desktop app only (`403 desktop_app_required`). Building settings need Builder, running need the run permission |
| | `POST /audit/ai-jobs` | Signed in |
| | `POST /ai-gateway/verify` (the signed ticket is the proof) | Public |
| `entitlement_routes.py` | `GET /entitlements/current`, `GET /usage/me`, `GET /usage/compiles[/{id}]`, `POST /usage/compile/{reserve,commit,release,refund}` (§14.4, §14.5) | Signed in; reserve needs Builder, and `edit` on the group |
| | `GET /usage/breakdown` | Admin |
| | `POST /entitlements/admin/billing` | `CONXA_ADMIN_TOKEN` |
| `cashfree_routes.py` | `GET /subscriptions/plans`, `GET /subscriptions/addons` | Signed in |
| | `POST /subscriptions/{create,verify,cancel}`, `POST /subscriptions/addons/subscribe` (§3.5) | Admin |
| | `POST /subscriptions/webhooks/cashfree` (signature checked, fails closed) | Public |
| `publish_routes.py` | `POST /workflows/{gen}/skill-packs/upload` (submit a version), unversioned `POST /workflows/publish` (§3.3) | Builder with `submit` on the group (moving a workflow also needs `edit` on its old group) |
| | `GET /workflows/{gen}/skill-packs/versions` | Builder with `view` |
| | `GET /workflows/generations` (unreachable: `/workflows/{id}` answers first, TODO CLOUD-12) | Signed in |
| | `POST /admin/workflows/generations` | `CONXA_ADMIN_TOKEN` |
| `release_routes.py` | `POST …/{gen}/releases/preview`, `GET …/releases/events`, `GET …/releases/{version}[/diff]` (§5.5) | Builder with `view` |
| | `GET …/{gen}/groups`; `POST …/releases/{version}/withdraw` | Builder; only the submitter or an admin may withdraw |
| | `PUT …/{gen}/groups/{group_id}`: creates only the `_default` group, anything else is `403 groups_admin_only` | Builder |
| | `GET …/{gen}/deployments`; `POST …/releases/{version}/{release,reject,rollback}`, `…/skills/{archive,unarchive}` | Admin |
| `ai_fix_routes.py` | `POST /workflows/{gen}/{ai-fixes,popup-answers,skippable-steps,learned-steps}`: each becomes a version that waits for the admin (§14.14a) | A person who may run that workflow, or an admin |
| `skillpack_update_routes.py` | `GET /workflows/{gen}/{workspace_id}/skill-packs/delta` and `GET /skill-packs/{workspace_id}/delta` (§5.6); `POST …/skill-packs/{slug}/artifacts` (§11.2) | Computer |
| | `POST /telemetry/runtime-start` (§14.8) | Public |
| | `GET /telemetry/runtimes`; `POST /telemetry/runtimes/revoke` | Signed in; revoke admin |
| `tracking_routes.py` | `POST /workflows/{gen}/{workspace_id}/tracking/events`, `POST /tracking/{workspace_id}/events` (§13); `GET /tracking/{ws}/policy` | Tracking token |
| | `GET /tracking/{companies,diagnostics}` | Signed in |
| | `GET /tracking/{dashboard,activity,roi-assumptions,drift}`, `/tracking/workflows/{company}/{slug}`, `/tracking/{ws}/runs[/{run_id}]`, `/tracking/{ws}/reconcile`; `PUT /tracking/roi-assumptions`, `/tracking/{ws}/policy` | Admin |
| `people_routes.py` | `/people…` (invite, make or remove admin, revoke, reinvite, reassign, devices), `/groups/{id}/access…`, `PUT /access/settings` (§17.1) | Admin |
| | `POST /computer-sign-in` (§17.5) | Signed in, an active person on the roster |
| `approval_routes.py` | `GET /approvals`; `GET /groups/{id}/delete-impact`, `DELETE /groups/{id}`, `POST /groups/{id}/restore` (§17.3) | Admin |
| | `GET /me/submissions` | Signed in |
| `admin_routes.py` | `POST /onboarding` | Signed in |
| | `POST /groups`, `PATCH /groups/{id}`, `GET /computers`, `POST /computers/{id}/sign-out`, `/fixes…`, `/dashboard/{fleet,attention}`, `/groups/summary`, `/impact` (§17.7) | Admin |
| `workflow_routes.py` | `GET /workflows`, `/workflows/skill-packs[/current]`, `/workflows/{id}` | Signed in |
| | `GET /workflows/name-check` | Builder |
| | `POST /workflows`, `GET /workflows/summary`, `GET /workflows/{skill}/runs`, `DELETE /workflows/{id}` | Admin |
| `studio_sync_routes.py` | `/studio-sync/{status,manifest,files…,bundles…}` (§17.6). All but `status` answer `503 sync_disabled` when sync is off and `409 sync_local_only` in local mode | Builder; a commit needs `create` or `edit` on the group |
| | `GET·PUT /access/storage`, `POST /access/storage/test` | Admin |
| `group_apps_routes.py` | `GET /groups/apps`; `PUT /groups/{id}/apps` (§17.8) | Signed in; writing needs Builder with `edit`, removing needs an admin (`403 admin_only_remove`) |
| `app_graph_routes.py` | `GET /app-graphs`, `…/{app_key}/field`, `…/{app_key}/contributions`; `PUT·DELETE …/{app_key}/contributions/{id}` (§12.5) | Signed in |
| `events_routes.py`, `bug_report_routes.py` | `POST /events` (audit events from the app, §14.10), `POST /bug-reports` | Signed in |
| `legal_routes.py` | `GET /legal/current`, `GET·POST /legal/acceptance` (§5.2) | Signed in |
| | `GET /legal/acceptances` | Admin |
| `notices_routes.py` | `GET /notifications`, `POST /notifications/read` (the bell) | Admin |
| `product_routes.py` | `GET /me`, `/workspaces/current`, `/dashboard`, `/usage`, `/billing/subscription`; `GET·PATCH /packages/bundles/{slug}/release` | Signed in; `PATCH` admin |
| | `GET /audit-events` | Admin |

Plan "ops tier" checks sit in front of the dashboard, drift, policy and audit routes; every current plan passes them.

There are no installer routes.

## 3.3 Permanent Back-Compat Surfaces

Kept forever: each is depended on by a shipped artifact (a `pack.json` baked at install time, a Studio release in the field, or client error parsing) that can't be migrated. Code sites carrying one point here.

| Surface | Depended on by | Removable when |
|---|---|---|
| Unversioned `POST /api/v1/tracking/{workspace_id}/events` | Computers whose `pack.json.tracking.tracking_url` predates the versioned route | Never, practically |
| Unversioned `POST /api/v1/workflows/publish` | Pre-generation Studio builds | Never, practically |
| Unversioned `GET /api/v1/skill-packs/{workspace_id}/delta` | Installed `pack.json` URLs | Never, practically |
| `updates/conxa-{runtime,app}-manifest` shims | Runtimes not yet on the unified manifest | All runtimes migrated (self-reinforcing) |
| `saas.py` static-secret proxy identity (`x-conxa-proxy-secret`, no replay protection) | The website's `/api/v1/*` proxy, which sends this form (`CONXA_API_PROXY_SECRET` there, `SKILL_API_PROXY_SHARED_SECRET` on the cloud) | The website sends the signed (HMAC) form |

One hazard: several routers share the bare `/workflows` prefix, so `include_router` order in `main.py` matters (see the comment above those calls).

## 3.4 Request Middleware & Principal

`app/api/security.py::ProductionRequestMiddleware`:

1. Attaches a request ID.
2. Enforces body limits (`_body_limit_for_path`): 1 MB in general; larger for publish and skill-pack uploads, bug reports (35 MB), one studio-sync file (12 MB), video analysis and vision calls. A new upload route that is missing from that function silently gets 1 MB.
3. With `SKILL_AUTH_REQUIRED=true`, verifies `Authorization: Bearer` against Clerk JWKS (or the CI admin token) and sets `request.state.auth`. A bad token is 401; an unlisted `azp`/`client_id` is `403 invalid_authorized_party`.
4. Public bypass (`PUBLIC_PATHS` and the lists below it): health, update manifests and artifacts, the engine's start-up ping, telemetry ingest, the policy GET, delta GETs, the Cashfree webhook and the AI gateway check. Versioned runtime routes under `/api/v1/workflows/{gen}/{workspace_id}/…` are exempted **by suffix** (`/skill-packs/delta`, `/tracking/events`, `/artifacts`), because exempting the `/api/v1/workflows/` prefix would open the dashboard routes. Each exempt route checks its own token.

`app/services/saas.py::Principal` (frozen dataclass): `user_id`, `workspace_id` (Clerk `org_id` or `personal_<user_id>`), `workspace_slug`, `workspace_name`, `role` (`owner|admin|member`), `email`, `name`, `auth_provider` (`clerk|local`), `identity_source`, and `client` (`dashboard`, `studio` or `unknown`, from the verified token, never from a header). Local dev (`SKILL_AUTH_REQUIRED=false`) uses a synthetic principal.

Routes take the principal from `deps.current_principal`, which also answers `401 account_revoked` and `403 employee_email` (a dashboard token whose email is an employee's), finds an app token's company by verified email, and notes the app version. `GET /workflows`, `/workflows/skill-packs[/current]`, `/workflows/{id}`, `GET /telemetry/runtimes` and the runtime revoke route call `saas.principal_from_request` directly and skip those checks (§18).

`_normalize_org_role` strips Clerk's `org:` prefix and lowercases. A user with no active org is in their own personal workspace and normalizes to **`owner`** (defaulting to `basic_member` locked solo users out of every `require_admin` route). Both identity paths pass `personal_workspace=not org_id`; covered by `tests/test_llm_proxy_and_publish.py`.

## 3.5 Billing

Cashfree (`app/api/cashfree_routes.py`, mounted at `/api/v1/subscriptions`).

- **Subscriptions:** `POST /create` calls Cashfree's `/pg/subscriptions` API (version 2025-01-01) and returns a session the website opens with Cashfree's browser script. Workspace↔subscription↔tier mapping lives in `cashfree_sub_workspace` KV, because Cashfree does not know the workspace. `POST /verify` resolves the tier from `plan_details.plan_id` and answers pending while the bank has not approved. The webhook answers 503 with no webhook secret set and 400 for a bad signature. Activation/charge webhooks persist `current_period_end`, so paid usage windows reset on the payment date.
- **Add-ons** are separate Cashfree subscriptions (`POST /addons/subscribe`, needs an active paid plan: `409 addon_needs_paid_plan`), recorded in `billing["addons"][subscription_id] = {addon, status}` by `verify_subscription` and the webhook; they never change `plan` or its own subscription. Bundles (`addon_small/medium/large`: +5/+15/+50 computers, +20/+60/+150 builds, +2M/+6M/+15M AI tokens) add to the limits only on a paid plan. `privacy` sets `data_privacy` on Office and Company (Business and Enterprise include it: `409 privacy_already_included`). `/entitlements/current` reports the flag; nothing in the app or website reads it. Plan ids are one env var per product and interval, for example `CASHFREE_COMPANY_PLAN_ID`, `CASHFREE_ADDON_SMALL_PLAN_ID`, `CASHFREE_ADDON_MEDIUM_PLAN_ID`, `CASHFREE_ADDON_LARGE_PLAN_ID`, `CASHFREE_PRIVACY_PLAN_ID` and `CASHFREE_PRIVACY_ANNUAL_PLAN_ID`. One-time credit packs are not sold; a balance left in `credit_wallet` is still spent.

Prices and the reasons behind them: `docs/cost_model.md`. Contracts: `docs/Backend-Schema.md` §5.4.
