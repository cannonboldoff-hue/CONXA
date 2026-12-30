# 16. Security Model

Numbered gaps and fix status live in `docs/Security.md` (SG-01…). This section is the boundary summary.

| Boundary | Mechanism |
|---|---|
| Cloud API | Clerk JWT (RS256 via JWKS); `require_admin` RBAC on release, reject, rollback, archive, workflow create/delete, people, groups, billing and AI settings. Publishing needs `submit` on the group (§17.1) |
| Company id in a URL or body | Never trusted for a write: `deps.own_workspace_slug` requires the caller's own workspace id or slug (403 `workspace_forbidden`) and returns the slug to store under; stored owners are compared for subscription and add-on verify (SG-28) |
| Conxa app login | Clerk PKCE (S256), tokens in the OS keyring. An app token is never admin (§17.1) |
| Runtime → cloud | Per-person machine token (only its hash is stored), limited to the groups that person may run, and a write-only tracking token (§5.4) |
| Target-platform sessions | Runtime: AES-256-GCM, per-machine key in the OS keychain. Studio: DPAPI (Windows) or Keychain (Mac). Never leave the machine; never in build output |
| Update integrity | Ed25519-signed manifest (key baked into host) + SHA-256 per artifact + `--selfcheck` for the host |
| Governance policy | Ed25519-signed, same key; signed `expires_at` (§13.5) |
| Telemetry integrity | HMAC chain per batch (§13.4); no-token fallback rejected in production (`SKILL_TRACKING_HMAC_SECRET`/`SKILL_AUTH_REQUIRED`, SG-05) |
| Website → cloud identity | The website's proxy sends a shared secret with the user and company ids, plus the Clerk token; an HMAC-signed header form is also accepted (§3.3) |
| Body limits | 1 MB in general, larger only for named upload routes (§3.4) |
| CORS | Explicit allow-list (`SKILL_CORS_ORIGINS`) + Vercel preview regex |
| Local inbound surface | Hand-over loopback listener only while pending, per-pause token (§12.4); the browser pane's control channel is loopback with a per-process token (§4.7a) |
| Recovery safety | Uniqueness-gated resolution and overrides; destructive/entity halts; safe-label dismissal allow-list (§11, §10.6) |

**Accepted risks:**
- A stolen machine token can download that one person's released workflows until the admin signs the computer out or revokes the person. It opens no sign-in.
- Local file-drop signals (`resume/`, `login-done/`) trust the local user.
