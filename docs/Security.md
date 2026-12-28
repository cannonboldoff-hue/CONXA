# Security Gaps

The live list of known security gaps and the rules that keep closed ones closed. The security model itself is in [`TRD.md`](TRD.md) §15. General technical debt is in §17. Code comments cite these numbers: never reuse or renumber one.

**Severity:** Critical = exploitable without insider access, at scale. High = needs one more condition, large effect. Medium = limited effect, or needs partial access. Low = defence in depth.

## Open and mitigated

| ID | Title | Severity |
|---|---|---|
| [SG-09](#sg-09--no-code-signing-on-self-update-binary) | Updates are signed by a manifest, but the engine program itself is not code-signed | High, half fixed |
| [SG-12](#sg-12--company-name-used-in-file-paths-without-re-validation) | The company name in `pack.json` is used in file paths without a second check | Low |
| [SG-13](#sg-13--a-persons-identity-on-a-run-is-only-as-good-as-the-computer) | A person's identity on a run is only as good as the computer | Low |
| [SG-14](#sg-14--company-ai-key-at-rest) | Every company's own-AI key is encrypted under one key | Medium |
| [SG-16](#sg-16--analytics-retention-as-data-minimisation) | Old analytics are hidden, not deleted | Low |
| [SG-19](#sg-19--one-signing-key-now-covers-two-artifacts-no-rotation) | One signing key covers two things and cannot be rotated | Low |
| [SG-20](#sg-20--popup-shape-telemetry-app_obs-leaves-the-customer-machine) | The shape of popups leaves the computer as telemetry | Low, mitigated |
| [SG-21](#sg-21--recording-video-is-sent-to-twelvelabs-through-the-conxa-cloud) | Recording video is sent to TwelveLabs through Conxa Cloud | Medium, mitigated |
| [SG-22](#sg-22--clipboard-steps-and-the-data-an-agent-span-is-shown) | Clipboard steps, and what an AI agent step is shown | Low, mitigated |
| [SG-23](#sg-23--an-unrecorded-popup-can-be-answered-by-the-mcp-client) | An unrecorded popup can be put to a model | Low, mitigated |
| [SG-24](#sg-24--an-agent-span-can-go-anywhere-with-the-signed-in-browser) | An AI agent step can go to any site with the signed-in browser | Medium |
| [SG-25](#sg-25--the-recording-persons-account-text-in-a-shipped-package) | The recording person's own name or email inside a package | Medium, mitigated |
| [SG-26](#sg-26--step-facts-are-sent-to-a-decision-model-through-the-conxa-cloud) | Step facts are sent to a decision model | Low, mitigated |
| [SG-29](#sg-29--group-permissions-and-the-admin-boundary-2026-11-28) | What group permissions do and do not enforce | Medium, residual limits |
| [SG-31](#sg-31--studio-workspace-sync-2026-11-28) | Workspace sync stores recorded work in the cloud | Medium, off by default |
| [SG-32](#sg-32--a-company-ai-key-is-sent-to-company-computers-2026-12-05-gateway-added-2026-12-06) | A company AI key is sent to that company's computers | Medium, mitigated |
| [SG-33](#sg-33--an-ai-fix-is-a-new-version-sent-by-someone-who-only-runs-the-workflow-2026-12-06) | An AI fix is a new version sent by someone who only runs the workflow | Medium, mitigated |
| [SG-34](#sg-34--events-test-results-and-the-shared-google-sign-in-2026-12-06) | Events, test results and the shared Google sign-in | Rules |
| [SG-36](#sg-36--employee-email-gate-2026-12-07) | One email is an admin or an employee | Medium, mitigated |

## Closed

Each was fixed, or the part it was about was removed. The rule on the right must still hold. The full original entries are in [`archive/Security-2026-12-28-full.md`](archive/Security-2026-12-28-full.md).

| ID | What it was | Rule that keeps it closed |
|---|---|---|
| SG-01 | Any member could publish and change a workspace | Every admin route calls `rbac.require_admin`; roles come from `services/access.py` |
| SG-02 | Identity could be set through a shared header | The caller is taken only from a verified token |
| SG-03 | `X-Forwarded-Host` was trusted for links | Links are built from `SKILL_API_BASE_URL` |
| SG-04 | Rate limits were lost on restart | Limits are stored in the `rate_limits` namespace |
| SG-05 | Any tracking token was accepted without a secret | Production refuses to start without `SKILL_TRACKING_HMAC_SECRET`; no match means 401 |
| SG-06 | Telemetry batches had no size limit | Batch count and field length are capped (`tracking_routes.py`) |
| SG-07, SG-08, SG-17 | Company installers were public and carried a shared token | There are no company installers and no shared sync token. Computers sign in as a person |
| SG-10 | A guessable temporary file name in the updater | Updates go into versioned folders; the script is gone |
| SG-11 | Saved sign-ins fell back to plain files in silence | The fallback warns in the log and is retried (`auth_manager.js`) |
| SG-15 | A machine fingerprint was stored | Computers are counted by sign-in, not by hardware. The app still sends a one-way machine hash with cloud calls: treat it as a device identifier |
| SG-18 | The seat limit was not enforced | There are no seats. The plan limits computers, checked at `POST /computer-sign-in` |
| SG-27 | Studio's saved sign-ins were plain files | `saved_session.py` is the only reader and writer; files are locked with Windows DPAPI. On a Mac the key is in the Keychain |
| SG-28 | A company id in the URL or body was trusted for writes | `deps.own_workspace_slug` on every write; tested in `test_cross_company_isolation.py` |
| SG-30 | A person could be tricked into confirming a stranger's code | The code sign-in is gone; `POST /computer-sign-in` uses the person's own token |

---

## SG-09 — No Code Signing on Self-Update Binary

**Severity:** High — ⚠️ Partially Fixed 2026-07-01 (manifest signing done; binary Authenticode signing still open)  
**Component:** Runtime — `runtime/manifest_manager.js`, `.github/workflows/build-runtime-host.yml`

### Description (original)

The runtime self-update mechanism downloaded `runtime-win.exe` from a URL supplied in an unsigned manifest (`GET /api/v1/updates/runtime-manifest`), verifying only a SHA-256 hash. Three problems: (1) the manifest URL/content wasn't code-signed by Conxa, (2) the downloaded binary itself wasn't Authenticode-signed, (3) if the manifest endpoint or CDN delivery were compromised, an attacker could replace both the manifest hash and the binary — the SHA-256 check would pass because the hash came from the same compromised source. The old `.bat`-based apply mechanism (`runtime.exe.next`) has since been removed entirely (see SG-10).

### Fix Applied (manifest half)

The Enterprise-Grade Auto-Update Architecture (2026-07-01) replaced the unsigned manifest with a single Ed25519-signed `GET /api/v1/manifest.json`. `runtime/manifest_manager.js:verifyManifestSignature()` verifies the signature against a public key baked into the host exe at build time (`global.__manifestPublicKey`, stamped from `package.json`) — the trust anchor lives in the already-installed binary, not fetched from the network, exactly as the original recommendation asked. A manifest that fails verification is discarded outright and treated identically to a network failure (falls back to the last previously-verified cache). `updateHostComponent()` additionally spawns the freshly-downloaded exe with `--selfcheck` before `current` is ever pointed at it.

### Still Open (binary half)

**Hardening since (2026-08-04):** `app/main.py::_validate_production_config()` now refuses to boot the backend when `SKILL_AUTH_REQUIRED=true` and `CONXA_MANIFEST_SIGNING_KEY` is unset. Without the key, `manifest_signer.load_signing_key()` returns `None` and `/api/v1/manifest.json` is served **unsigned** — which every runtime then discards as unverifiable, silently halting self-updates platform-wide with no error surfaced on either side. Failing the boot converts that into a loud misconfiguration.

The downloaded `conxa-runtime.exe` itself is still **not Authenticode-signed** — only its SHA-256 (sourced from the now-signed manifest) is checked. If the manifest signing key (`CONXA_MANIFEST_SIGNING_KEY`, server-side only) were ever compromised, an attacker could still ship an arbitrary signed manifest entry pointing at a malicious binary. `build-runtime-host.yml` has no `signtool` step for `conxa-runtime.exe` (unlike the Studio Electron installer — see Sales-Blockers.md 2.5, which has inert `electron-builder.yml` signing scaffolding for the *Studio* installer, not this binary).

### Recommended Fix (remaining)

Sign `conxa-runtime.exe` with a Conxa Authenticode certificate as part of `build-runtime-host.yml`, and verify the signature in `manifest_manager.js` before `_selfcheck`/activation — a second, independent trust check beyond the manifest's own signature, so a compromised manifest-signing key alone is insufficient to install a malicious binary.

---

## SG-12 — Company Name Used in File Paths Without Re-Validation

**Severity:** Low  
**Component:** Runtime — `runtime/auth_manager.js` (line 77, 99), `runtime/sync.js`

### Description

The runtime reads `company` from the `pack.json` files in `SKILL_PACKS_DIR` and uses it directly in `path.join(sessionsDir, `${company}_state.json`)`. The value is not re-validated against the slug allowlist (`[a-zA-Z0-9-_]`) before use.

Company slugs are validated server-side by `_validate_slug()` when published, and the `pack.json` files in `SKILL_PACKS_DIR` are written by `sync.js` (which verifies SHA-256 integrity). However, if a user manually edits `pack.json` and sets `company` to a path-traversal value (e.g. `../../etc/passwd`), `path.join` on Node.js would resolve it relative to the session directory.

On Windows, `\` in the company field would also traverse directories.

### Current Mitigation

`path.join` normalises `..` components but does not restrict the result to stay within `sessionsDir`. Exploitation requires local file access to modify `pack.json`, which already implies significant local access.

### Recommended Fix

Add a slug validation function in `sync.js` / `auth_manager.js` and sanitise the `company` field when reading from disk:
```js
function isValidSlug(s) { return /^[a-zA-Z0-9_-]{1,64}$/.test(s); }
```
Reject packs with invalid company slugs during sync load.

---

## SG-13 — A Person's Identity On A Run Is Only As Good As The Computer

**Severity:** Low
**Component:** Runtime — `runtime/app/tracker.js`, `runtime/app/install_identity.js`

Each computer signs in as a person (`docs/TRD.md` §5.4), and the cloud takes the person from that token. Limits: the token is a file in the user's own folder, not in the OS keychain, so someone with access to that Windows account can use it; the `uid` in telemetry is a locally made installation id, not a person, and must not be shown as one. Tokens are stored hashed in the cloud and can be revoked. A revoked or offline computer keeps its last workflows until its next sync, and `plan_gate.js` stops runs when the plan is off.

---

## SG-14 — Company AI Key At Rest

**Severity:** Medium  
**Component:** Cloud API — `app/services/ai_settings.py` (was `byok.py`)

### Description

Business and Enterprise workspaces may set their own AI (`docs/TRD.md` §13.7). The API key is AES-256-GCM
encrypted before storage in the `workspace_ai` KV namespace,
under a single symmetric key read from `SKILL_BYOK_ENCRYPTION_KEY`. Consequences of that design:

1. Every workspace's BYOK secret is encrypted under the **same** key — a leak of
   `SKILL_BYOK_ENCRYPTION_KEY` decrypts every stored key at once, not just one workspace's.
2. There is no key rotation mechanism. Rotating `SKILL_BYOK_ENCRYPTION_KEY` would need to
   decrypt-then-re-encrypt every stored record with the old key still available — not automated today.
3. The unconfigured-key failure mode is safe by design (it refuses to
   encrypt/decrypt rather than falling back to plaintext), but that only protects against
   misconfiguration, not against the key itself leaking (e.g. via the deploy environment).

### Recommended Fix

Acceptable while few companies use their own AI. Move to a per-workspace data
key wrapped by a managed KMS (envelope encryption) before many do — that bounds a single
key leak to one workspace and makes rotation tractable.

---

## SG-16 — Analytics Retention As Data Minimisation

**Severity:** Low  
**Component:** Cloud API — `app/services/tracking.py`

### Description

Per-plan analytics retention (`docs/TRD.md` §13.5) is enforced by filtering `_visible_run_records`/`_visible_runtime_registrations` **on read**.
There is no write-side prune: telemetry older than a workspace's retention window still exists in
storage, it's just no longer returned by the query paths a workspace's own dashboard uses. This is
correctness-complete for the customer-facing promise ("you can't see data older than N days") but not
a real deletion guarantee — the raw event rows remain in `tracking/{company}` KV until something else
removes them.

### Recommended Fix

Add an amortised prune job (on ingest or a periodic sweep) that deletes rows past the longest
contractually-possible retention window. Tracked in `TODO.md`.

---

## SG-19 — One Signing Key Now Covers Two Artifacts, No Rotation

**Severity:** Low  
**Component:** Cloud API / Runtime — `app/api/manifest_signer.py`, `runtime/app/manifest_manager.js`, `runtime/app/policy_gate.js`

### Description

PROD-18's governance policy document (`GET`/`PUT /api/v1/tracking/{workspace_id}/policy`,
`app.services.tracking.write_governance_policy`) is signed with the same Ed25519 keypair
that already signs the runtime self-update manifest, verified with the same
`verifyManifestSignature` on the runtime side. This was a deliberate reuse — it adds no
new trust anchor and no new crypto code — but it does mean a single keypair, stored only
as the `CONXA_MANIFEST_SIGNING_KEY` env var with no key ID and no rotation mechanism (this
was already true of the manifest alone before this change; see the "no code signing" gap
in TRD §17 for the original context), now backs two independent artifact types. Rotating
the key requires coordinating both consumers at once, and there is no way to distinguish
"signed with the current key" from "signed with a retired one" on either side.

The signed policy document does carry a `key_id` field (`"conxa-manifest-1"` today), but
nothing reads it — it exists purely so a future rotation is a data change instead of a
wire-format break.

### Recommended Fix

Not built. When rotation is actually needed: add key-ID-aware verification on the runtime
side (try the current key, fall back to a short-lived set of recently-retired keys keyed
by `key_id`) and a rotation window on the cloud side (sign new artifacts with the new key,
keep the old key valid for verification only until every deployed runtime has picked up
the new public key via a runtime update). Tracked in `TODO.md`.

---

## SG-20 — Popup-Shape Telemetry (`app_obs`) Leaves The Customer Machine

**Severity:** Low (mitigated)
**Component:** Runtime / Cloud API — `runtime/app/scrub.js`, `runtime/app/app_knowledge.js`, `app/api/app_graph_routes.py`

### Description

When a run meets a decision popup it cannot place, the runtime emits an `app_obs` telemetry event
(`docs/Backend-Schema.md` telemetry table). Until now no event carried page-derived text off the machine
(the only exception, `drift_detected.url`, is a known wider field). `app_obs` carries the page **host and
route**, up to eight **title words** and up to six **button labels**.

Mitigations in place: everything goes through `scrub.js` (URLs, emails, quoted spans, file-like words and
any word with a digit removed; a label that needed any scrubbing is dropped whole; route segments with a
digit or 16+ characters become `:id`; the popup's message is never sent), which is tested against the same
cases as the Studio-side scrubber so the two cannot drift; events are only sent when telemetry is already
enabled for the pack; the cloud re-bounds every field on read; data is workspace-scoped, behind the same
plan gate and retention as the drift queue; nothing is aggregated across workspaces.

### Residual risk

The scrubber is heuristic: a button label that is itself sensitive text with no digit, quote, dot or `@`
(for example a person's first name used as a button) would pass. Titles and labels of *decision popups* are
overwhelmingly application chrome, which is why only decision popups are reported.

### Recommended Fix

If a customer needs it, add a pack-level switch that disables `app_obs` while leaving other telemetry on.
Cross-workspace sharing of popup shapes (TODO APP-1, phase 8) must not be enabled before this entry is
re-reviewed.

---

## SG-21 — Recording Video Is Sent To TwelveLabs Through The Conxa Cloud

**Severity:** Medium (mitigated)
**Component:** Studio / Cloud API — `conxa_compile/video/prepare.py`, `services/video_analysis_client.py`, `app/api/video_routes.py`, `app/services/twelvelabs.py`

### Description

Since the understanding-first pipeline (`docs/archive/artifacts/understanding-first-pipeline/`), every recording's
video leaves the machine: Studio prepares one 720p/10fps copy and uploads it to `POST /api/v1/video/analyze`,
the cloud forwards it to TwelveLabs (Pegasus) and deletes the TwelveLabs copy afterwards. TwelveLabs is a
**new processor of customer data** and needs a line in customer terms. Before this, no recording video
ever left the computer.

Mitigations in place: the TwelveLabs key lives only in the cloud (`SKILL_TWELVELABS_API_KEY`); the upload
needs the same Clerk token, known-client header and trial/seat checks as the LLM proxy, and the job result
is readable only by the workspace that started it; the uploaded asset is deleted in a `finally`; analyzed
seconds are metered per workspace per month (`video_usage`) with a quota; **password fields are always
blurred** in the prepared copy (from the first keystroke until the page changes), and the
`blur_all_typed_values` entitlement blurs every typed-into field; click rings are drawn only on the copy
that is sent, never on the page being recorded; the result is cached by the prepared video's SHA-256 so a
recompile or edit never re-uploads.

### Residual risk

The blur follows recorded element positions (padded 8 px). A field that moves while it holds a value
(a scroll, an animation) can slip past its box, and everything else on the screen is sent as recorded
(names, amounts, other tabs' content). The job store is in memory, so a cloud restart loses an in-flight
analysis (Studio resubmits). Pegasus is a hard dependency, so an outage blocks new recordings from being
understood.

### Recommended Fix

Check every trial recording's `prepared.mp4` for blur leaks before trusting the blur; add the processor to
customer terms and the DPA; consider a per-workspace switch to refuse video upload for customers whose
policy forbids it; move the job store to the database (CLOUD-21) so a restart does not lose analyses.

---

## SG-22 — Clipboard Steps And The Data An Agent Span Is Shown

**Severity:** Low (mitigated)
**Component:** Runtime — `runtime/app/handlers.js` (`clipboard_write`, `clipboard_read`), `runtime/app/agent_span.js` (`readAttachments`, goal fill-in)

### Description

Two runtime features move customer data to places it did not go before.

1. **Clipboard steps.** The browser clipboard is the computer's clipboard. `clipboard_write` leaves its text
   there until something replaces it, so a workflow that writes a secret (a `{{password}}` input) leaves it
   readable by other programs. `clipboard_read` can see whatever the person last copied, in any program.
2. **Agent-span data.** `{{inputs}}` named in an agent span's goal, the run's non-secret-looking inputs, and files named in `attach`, are sent to
   the MCP client's model. Text in a downloaded file (or on a page) is third-party content and can try to give
   the model orders (prompt injection).

### Mitigations in place

Clipboard: runs only on a secure page in front, per origin, behind a deadline; a read binds into the run's
inputs only (never an event, a failure report or the run's `outputs`) and no error contains clipboard text; the
editor says plainly that written text stays on the clipboard. Agent span: only inputs the author names in the
goal are filled in, and the context sent to the agent lists any input whose name looks secret (password, token, key, otp, cookie, auth, credential) as `(hidden)`; attachments are limited to text files inside this run's own download folder (a
caller-supplied path elsewhere is refused), cut at 64 KB, and framed as untrusted data; the answer is checked
against the span's answer schema; `patch_gate` stops a destructive step from directly following a free-form span or
being gated by its answer (only a confirm-only `{confirmed: true}` question may).

### Residual risk

An author can still put a secret in a span goal or write one to the clipboard; the runtime cannot tell
a secret input from any other. Clipboard text is not cleared after a run. A model that follows instructions
hidden in an attached file can still give a misleading answer to a safe step.

### Recommended Fix

Mark inputs as secret in the editor and refuse them in `clipboard_write` and span goals; offer
`restore previous clipboard after the step`; show attached file names to the person before an unattended run.

---

## SG-23 — An Unrecorded Popup Can Be Answered By The MCP Client

**Severity:** Low (mitigated)
**Component:** Runtime — `runtime/app/run.js` (`agentPopupPause`, `answerBlockingPopup`, `askAboutBlockingPopup`), `runtime/app/fork.js` (`agentPopupChoices`, `isIrreversibleLabel`), `runtime/app/fork_pause.js`, `runtime/app/server.js` (fork resume)

### Description

Until 2026-11-05 a popup that asks a question was never answered on anyone's behalf: an unrecorded one was
left alone, a recorded one followed the author's policy, and only a person could pick. EXEC-49 lets the MCP
client (Claude Desktop, or Build Studio's own model when "let AI answer" is on) pick one button of a popup
**nobody recorded**. A wrong pick on a real application (Replace the wrong file, Keep the wrong copy) is a
data change made without the owner's say.

### Mitigations in place

The runtime parks and asks; it never picks itself. Only the popup's own visible buttons are offered, and the
pick is checked again against the live page at click time. A popup with **any** irreversible-looking button
(delete, remove, erase, permanently, pay, buy, purchase, order, checkout, send, submit, publish, transfer,
revoke) is never offered: the run stops. It also stops in a dry run, inside a repeated step or an option body,
for a step the compiler marked destructive, on a scheduled run, and when the author's own fork says
`unknown_policy: stop`. The request tells the client to decide from the user's goal and to ask the user in the
chat when unsure. Every answer is logged (`fork_decision` `source: "agent"`, telemetry `fork_decided src:
"agent"`, and the popup's shape goes to the app map through `app_obs`) so the author can give it a standing
answer. A recorded popup is unchanged: a consequential option still never runs without `author_approved`.
The same popup handled more than twice in one run stops the run (`surface_loop`).

### Residual risk

The word list errs wide but cannot know a customer's vocabulary: a button called "Confirm" on an irreversible
action passes the list. "Replace" and "Overwrite" are deliberately answerable. The client may answer without
asking the user. Nothing here stops a client that ignores the instruction.

### Recommended Fix

Let the author mark words irreversible for an app (in the app map's policy page); show agent-answered popups
in the run report so the owner sees them without reading the log.

---

## SG-24 — An Agent Span Can Go Anywhere With The Signed-In Browser

**Severity:** Medium
**Component:** Runtime — `runtime/app/agent_span.js` (`refusalReason`, `perform`), `runtime/app/server.js` (`_resumeSpanStep`)

### Description

Since 2026-11-06 an `agent_span` is a Browser-Use-style agent: the MCP client sees the page and the workflow's
context and sends one action per call, and it may `navigate` or `open_tab` to **any** http(s) address. The old
one-site rule is gone. The customer's browser holds signed-in sessions, so a hostile page (or hostile text on a
normal page, in an attached file, or from `read_text`) that talks the model into following its own
instructions ("open this address and type the saved password") can act with the person's access. The runtime
cannot see the model's reasoning, only the action it asks for.

### Mitigations in place

Page text, element labels, read text and attached files are all framed as untrusted data, and the request
tells the agent that only the goal and the person are instructions. The agent never supplies a selector (an
element number from the list the runtime just sent); a password, file or hidden field is never filled; only
http(s) addresses are accepted (`javascript:`, `file:`, `data:` and browser-internal schemes are refused);
actions, tabs and the budget are bounded (at most 100 actions, 1800 s). A click or an Enter on something that
looks irreversible (`fork.js::isIrreversibleLabel`) is refused until the agent repeats it with
`user_confirmed: true`, and the instructions tell it to ask the person in the chat first. The span fails
closed on a scheduled run, in a dry run, inside a loop and inside a called workflow; `uses_agent: true` is in
the manifest; `patch_gate` keeps a span away from a destructive step. The Build Studio test routes the
"allow this?" question to a person and drops any `user_confirmed` the sandbox model sends.

### Residual risk

`user_confirmed` is trusted from the MCP client: a manipulated model can set it without asking. The word list
cannot know a customer's vocabulary ("Confirm" on an irreversible action passes). Navigation is not host-locked:
runs on a platform are serialized by `host_lock.js`, but a span that wanders to another site is not. A model
can still be tricked into a harmless-looking wrong action (a wrong tab, a wrong field).

### Recommended Fix

A per-span domain allow-list (default: the recorded hosts) that the runtime enforces on `navigate`, `open_tab`
and link clicks, and a short-lived confirm token minted by the runtime when the person answers (so the model
cannot invent one). Until then, use spans only where the signed-in browser is acceptable to expose.

---

## SG-25 — The Recording Person's Account Text In A Shipped Package

**Found 2026-11-13.** A hidden file input on Google Drive was recorded with `label_text` = the account chip ("Google Account", a name and an email). That text became a fallback selector (`label:has-text("…@…") + input`), a fingerprint field and a signal in the compiled skill, which is shipped to customers.

**Fix.** `selector_filters.py::drop_personal_target_text` runs once at the start of `build_prepare.py::prepare_compile_events` and blanks any target text (`label_text`, `aria_label`, `inner_text`, `name`, `title`, `placeholder`, `text`) that contains an email address, and any `label_text` over 60 characters (a label that long wrapped several elements). Nothing built later can carry what is not there. `skill_package_builder.py::_assert_no_account_text` stops a build whose saved skill still has an email in `target`, `identity_bundle`, `signals` or `compiled_selectors` (a workflow compiled before the fix) and tells the person to compile again.

**Residual.** A name without an email is not detected; only the length cap guards that. Typed values are not scanned.

**Update 2026-11-19 (WF-9 F-6).** `skill_package_builder_saved_skill.py` copied the video model's step words (`video_context`: `screen_after` and the others) into `recovery.json` raw, so a line like "The Email field now contains 'ravi.kumar1987@gmail.com'" shipped. Each field now goes through `app_graph/scrub.py::scrub_text` (200 characters), as the proof picker does. **Residual:** the scrub drops quoted spans, emails, file-like words and any word with a digit, so a name or address written as plain words with no digit or quote ("Ravi Kumar", "Park Road") still passes.

---

## SG-26 — Step Facts Are Sent To A Decision Model Through The Conxa Cloud

**Severity:** Low (mitigated)
**Component:** Studio / Cloud API — `conxa_compile/compiler/proof_picker.py`, `app/llm/decisions.py`, `POST /api/v1/llm/proxy/decide`

### Description

At compile time the proof picker sends each step that starts work (an upload, send, save, delete) to a decision
model (`openai/gpt-6-luna-decisions`, reached through OpenRouter) and gets back a probability per kind of proof.
That is one more outside processor of workflow data, beside the text/vision pool and TwelveLabs (SG-21).

Mitigations in place: the key lives only in the cloud (`LLM_DECISIONS_API_KEY`); the route has the same
Clerk token, known-client, trial and quota gates as the LLM proxy; what is sent is value-free step facts only
(the step's kind and intent, the button's label, the video's one-line "screen after", the app's own progress/success
words, input *names*), every text going through `app_graph/scrub.py` (quoted spans, emails, file-like words and any
word with a digit are dropped); no typed value, file name, address or screenshot is sent; the model returns only
numbers and can never write a check, selector or rung. With no key the feature is off.

### Residual risk

The intent, screen-after and purpose lines are model-written text about the recording and are only as clean as the
scrub: a name written as plain words with no digit or quote can pass it. The decision model's own retention terms
have not been reviewed.

### Recommended Fix

Add the processor to customer terms and the DPA; review the provider's retention and training terms before the key is
set in production; consider sending the button label and kind only.

---

## SG-29 — Group Permissions And The Admin Boundary (2026-11-28)
Roles and group permissions are enforced server-side (`app/services/access.py`); desktop-app tokens are never admin; run analytics and the audit log are admin only. **Limits:** recording and editing happen on the person's computer, so the cloud enforces at sync, publish, compile reservation and the model proxy, not on local files. The boundary for running is the filtered workflow download. Cloud workflow and skill-pack metadata reads are still visible to any organization member.

---

## SG-31 — Studio Workspace Sync (2026-11-28)
Recorded steps, page details and chats are stored in the cloud, unencrypted in the database. Off by default; do not enable until the privacy draft is published and the database is off the free plan. A file is served only through a bundle the caller can see; someone who already knows a file's SHA-256 could attach it to their own bundle. The Enterprise bucket secret is encrypted with the BYOK key, and storage addresses must be public HTTPS.

---

## SG-32 — A company AI key is sent to company computers (2026-12-05; gateway added 2026-12-06)

**Component:** `GET /api/v1/workspace/ai/computer`, `services/company_ai.py`, `services/ai_gateway.py`. **Severity:** Medium. **Status:** mitigated by a gateway mode; the raw-key mode stays and is warned about in the dashboard.

Raw-key mode needs the key on the computer. It goes only to the desktop app (never the dashboard), the building key only to
Builders, is held in memory and not logged. A person who controls their own computer can still extract it, and a key they
already had stays valid until the admin rotates it. **Gateway mode** (`auth: conxa_ticket`) closes this: no key leaves the
cloud or sits on a computer. Each computer gets a 15-minute signed ticket and the company's gateway verifies it with Conxa
(`POST /api/v1/ai-gateway/verify`), so a removed person stops working at once. Residual: the verify route is open (the
signed ticket is the proof) and the gateway itself must be run safely by the company; a ticket stolen from memory works until it expires.

---

## SG-33 — An AI fix is a new version sent by someone who only runs the workflow (2026-12-06)

**Component:** `POST /api/v1/workflows/{gen}/ai-fixes`, the admin's fix actions (`/fixes/{id}/...`). **Severity:** Medium. **Status:** mitigated by the cloud's own check and the admin.

Anyone allowed to run a workflow (`run` on its released group) may send a repaired version. The cloud never trusts the
computer: the stored file is rebuilt from the **live** snapshot with only the declared run of steps (at most 20) taken from
the submission, never the submitted bytes. The whole fix is refused when any earlier or later step differs, when the file's
shape or anything outside `steps` differs, when a replacement step is not a plain page action (an agent span, script, called
workflow or hand-over is refused) or carries a key outside the page-action set (no `policy`, `url`, `on_missing`), when it adds
an irreversible step or drops the flag from the steps it replaces, or when the live version moved on.
The version is stored `ready` and goes live only when the admin releases it: there is no automatic approval (removed 2026-12-07; an old stored flag is ignored). Audit:
`ai_fix_submitted`, `ai_fix_refused`, `ai_fix_released`, `ai_fix_rejected`, `ai_fix_rolled_back`. **Residual:** a runner can still
submit a harmless-looking click on the wrong element inside the declared range; the admin's diff review is what stops it, and rollback is one click.

---

## SG-34 — Events, test results and the shared Google sign-in (2026-12-06)
- `POST /events` keeps only allowlisted kinds and fields; others are dropped, and an event id is never stored twice.
- A test result stores outcome and build fingerprint only. Approval is checked server-side against it.
- The group app list holds names and addresses without query or fragment, never a cookie or session.
- One Google session file is copied between groups on the same computer only; it is never in the sync allowlist.
- A sign-in park keeps a live page open until the person answers or the park times out; the slot and host lock are released for the wait.

---

## SG-36 — Employee email gate (2026-12-07)

**Component:** `deps.current_principal`, `access.home_workspace`, `person_email_index`. **Severity:** Medium. **Status:** mitigated.

One email is an admin or an employee, never both. After Clerk has verified the token and its email, a browser (dashboard) token whose email is on any company's roster as an employee is refused `403 employee_email` on every route, so an employee can never reach admin pages by creating a company. An app token that carries no company is matched to its company by its verified primary email. There is deliberately no endpoint that tells a caller whether an email is known (it would let anyone list customers' staff); the app learns only its own answer at sign-in (`403 not_invited`). **Residual:** trust rests on Clerk's email verification, so email verification must stay on and organisation creation must stay off in Clerk. (Numbered SG-36: SG-34 and SG-35 were already taken.) The in-app password sign-in (plan SG-35) is not built: its Clerk spike could not be verified without credentials.
