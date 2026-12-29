# 10. Recovery Architecture

## 10.1 Two-Tier Cascade & Ceiling

> **Canonical recovery reference.** `README.md`, `AGENTS.md`, `docs/PRD.md`, `docs/App-Flow.md`, and `docs/cost_model.md` link here. There are **two behavioral tiers**. Internal tier numbers 1–4 survive in `CONXA_MAX_RECOVERY_TIER`, `manifest.json`'s `max_recovery_tier`, and `recovery_tier{N}` telemetry. Any doc describing a 4- or 5-tier cascade is stale.

**The split is by problem class, not cost.** Tier A fixes *when* (timing, obstruction: the element was right, the moment was wrong). Tier B fixes *identity* (the element really moved). **Tier A may change when or where it looks, never which element it settles for.** Stages that guessed a different element by text affinity and clicked `.first()` were deleted: a wrong click mutates the page and hands Tier B a state that no longer matches the recording.

**Before the cascade:** `run.js::isAuthFailure(page, steps)` (URL/title heuristic) fails the step immediately on a login redirect (§5.3.7). A login page the recording itself navigated to is exempt: the live URL (query, hash, and trailing slash stripped) is compared against every `navigate` step's recorded `url`. `badInput` errors also skip the cascade (§9.1).

| Tier | Fixes | Mechanism | LLM | Where |
|---|---|---|---|---|
| **A: Reflex** (internal T1/T2) | Timing and known obstruction | L1 exception ladder over all bundle signals (re-resolve, scroll, dismiss-overlay, wait-stable, wait-enabled, wait-navigation), then Layer 2: a11y re-probe (role+name through the matcher, fingerprint-checked, uniqueness-gated), transient retry (+250 ms), re-hover for menus, dialog scope (same selector inside an open dialog) (§10.3) | Zero | `cascade.js::recoverStep`, in-process; CI-guarded by `check_recovery_purity.js` |
| **B: Reasoning** (internal T3/T4) | Identity, and unrecognized obstruction | One **armed** payload: ranked indexed candidate digest, step intent, expected post-condition, executed-steps trace, failure + pre-step screenshots, recording-time reference image when present, overlay probe when relevant. The agent nominates; the runtime verifies | Text + vision | Agent-mediated: `failure_response.js` responds to `execute_skill`; the client resumes by calling it again |

The runtime never calls the model itself for Tier B.

### Tier B payload

- **Every round is armed.** The first round is the likeliest to succeed, so it gets the screenshots. `recovery_stage.js::nextRecoveryTier` depends only on the ceiling. A step gets **two rounds**; round two carries round one's nomination and what it actually matched.
- **Ranked digest** (`candidate_digest.js`): candidates are ranked against the recorded identity (anchor-text affinity > testid/id > role > tag), then serialized as `[i] role=… name="…"` up to 40k chars, whole entries only. **Rank-then-cap, never positional truncation.** The index is a transient prompt handle, never durable identity.
- **Current-state grounding** (`server.js::_buildFailureResponse`): the inventory is captured live after Tier A ran (remedies can change the page). The pre-cascade snapshot (`run.js::captureEarlyDomSnapshot`) is included, labeled, only when it differs. Also: compiled assertions, which assertion failed on a verify-fail, an executed-steps trace, and an instruction that the live page is ground truth and the reference image may be outdated.
- **The past:** `recorded_context` (parent, siblings, index, enclosing form from the recorder's `context`, plus `ancestors`: the nearest 6 of `bridge.js::captureAncestors`' chain as tag / id / classes / a ≤60-char text excerpt, never `outer_html`, read from the recording by `source_event` at build time (`_recorded_ancestors`); text goes through the typed-value and `scrub_text` scrubs, ids and classes with a digit are dropped, and a record-bound step keeps no text. Emitted into `recovery.json` by `_recorded_context_for_saved_step`, rendered by `recordedContextBlock` outside the 40k-char digest; under 1 KB per step); `visual_ref` (the recording screenshot, §10.2); `phase` (`_phase` via `handlers.js::enrichStepsWithRecovery`, rendered by `phaseHintBlock`). The reference image is described only when actually attached, since describing a missing image invites invention.

### Closing edge: `step_overrides`

`execute_skill` accepts `step_overrides: {"<idx>": {"candidate_index": n, "confidence": 0-1, "why": "…"}}` (preferred) or `{"selector": "…"}`, keyed like `resume_from`, optionally with a `dismiss` field (below).

- A `candidate_index` resolves to a selector derived when the digest was built (`[data-testid]` > `#id` > `internal:role[name]` > text, stored per skill in `recovery_stage.js`). A stale index is reported as `agent_override_rejected {reason: "stale-candidate-index"}` and the next response carries a fresh digest.
- The selector is injected via `_explicit_selector` (`run.js::applyStepOverrides`) and validated (`validateOverrideSelector`) against the recorded fingerprint. A unique match passes. A multi-match passes only if the `scoreCandidate` winner clears the uniqueness margin. No match or a tie is rejected (never `.first()`), and a fresh request reports what the selector matched.
- Overrides are honored only at ceiling ≥ 3, so a stray override can't rewrite a Studio test.

**Page parking** (`recovery_park.js`): recovery spans calls, so on a parkable failure (single run, ceiling ≥ 3, selector/verify failure, not auth/cancel/halt) the live page, context, and browser are parked per `${workspace_id}:${slug}` with a fingerprint (`capturePageFingerprint`: URL + interactive count + visible-text hash) and a TTL (`CONXA_RECOVERY_PARK_TTL_MS`, 180 s). On resume the fingerprint is recomputed. A diverged page discards the park and refuses the override. With no matching park, the resume is refused and the agent is told to restart the skill (never a silent fresh page mid-plan). Events: `recovery_park_created`/`_resumed`/`_discarded`/`_state_mismatch`, `recovery_resume_refused`.

**Stagnation cap:** if the page fingerprint is unchanged across `STAGNATION_LIMIT = 2` rounds, further rounds are refused (`recovery_stagnant_stop`).

**Retry budget:** `RETRY_BUDGET_MAX = 3` per (skill, step index). The map is process-wide and persists across MCP calls. `runPlan` clears the running skill's slice at the start of every call (as well as on success), so a failed run doesn't leave the next run pre-exhausted.

### App faults stop the run before the cascade (EXEC-49)

A step that failed because the **app** refused is not a moved element, and re-finding it cannot help, so `run.js::detectFault` (after the settle wait, before `recoverStep`) classifies it first and ends the run with a typed reason: `auth_expired`, `no_permission`, `network`, `rate_limited`, `duplicate`, `validation`, `not_found` (`fault_classify.js`, pure; `fc: fault_<kind>`, recovery-log `fault_detected`). Evidence is narrow on purpose: the browser being offline or a response status the page returned **after the step started** (`page_status.js`: a main-frame 4xx/5xx, or an xhr/fetch 401/403/429/5xx; a background 404 is routine and ignored) count for any step; the app's own words (a visible `role=alert` / `aria-live=assertive` region, or the message of an `aria-invalid` field, from `page_scripts.faultProbe`) count only when the step may already have acted, so a stale alert is never blamed on a step that never reached the page. **Read in every frame** (`run.js::probeFaults`, at most 12; 2026-12-19). **One exception to "may have acted":** a refusal tied to a box holding a value this run typed (never a secret) counts even when the step never pressed anything, since an app often greys the button out. `faultProbe` returns it apart: `mine` (an `aria-invalid` box's linked message, or an alert or error-class text in that box's form or dialog; matching no text rule it is `validation`, in any language) and `near` (a plain line in the box's own wrapper; counts only when its words say `duplicate`, so a fixed hint such as "Must be 10 characters" is not a refusal). The failed-test card then offers another value first, with Human Edit still on it. A popup that offers a choice is never a fault, nor is a fork step. A fault is non-parkable (`stepFailure` keeps `fault`/`faultKind`, `server.js` `parkable` excludes it): **no Tier B round is spent.** The sign-in-expiry redirect keeps its own path (`isAuthFailure`, §5.3.7) and its mid-run re-sign-in.

Three more stops added 2026-11-18 (WF-6 false success). (1) **An alert no step answers is a fault.** A native `alert()` in the dialog queue whose next step is not a popup step (`dialog_accept`/`dialog_dismiss`/`outcome_fork`) is closed with its only button, taken off the queue and ends the run as a fault quoting its text (`fault_classify.js::alertFault`: typed by its words, else kind `alert`, "The app showed a message: …"). It is checked right after the action, when the completion gate hands off on a native dialog, in `detectFault`, at the start of the next step and once after the last step (`run.js::failOnUnexpectedAlert`); after the action it never enters recovery. A `confirm()`/`prompt()` is a question and is never answered here. (2) **A dropped connection is a `network` fault.** A data-changing request this step started that failed with a connection error (`ERR_EMPTY_RESPONSE`, `ERR_CONNECTION_RESET`…; not `ERR_ABORTED`/blocked/`ERR_FAILED`) counts like a status (`classifyFault({dropped})`). (3) **A step that sent data is never done again.** When a non-idempotent step may have acted and its evidence notebook saw a non-background data-changing request, but its result never showed, the run stops before `recoverStep` (`fc: sent_no_result`, `recoveryHaltReason: "action-sent-request"`), since every cascade stage would re-dispatch it. Separately, Proof of Done: a `still_working` verdict on the plan's last step (`ctx.lastStep`) is `couldnt_confirm`, since no next step can take it over.

The same flags protect two other deliberate stops from being mistaken for exhausted recovery: a fork `stop` (`forkDecisionNeeded`) and a bad input (`badInput`). Before 2026-11-05 `stepFailure` dropped those flags, so such a failure was parked and handed to an armed Tier B round.

### Tier B can say "this is not a moved element" (EXEC-49)

`step_overrides: {"<i>": {"verdict": {"kind": "fault" | "decision" | "drift", "why": "..."}}}` ends the run with the agent's reason (`handlers.js::applyStepOverrides` sets `_agent_verdict`; `run.js::executeOneStep` throws it as a non-parkable stop). It is caution-only: a verdict can make a run stop sooner and can never make a step do more. The armed Tier B note (`failure_response.js::verdictNoteText`) offers it.

### Unrecognized overlays

When something that is not an ad frame covers a step's element, the failure is flagged `unknownOverlay` and carries the popup's title and buttons (`decisionDialog`). `failure_response.js` runs `page_scripts.js::overlayProbe` (hit-test three viewport points, walk to the outermost `dialog`/`role=dialog`/`aria-modal`/fixed/sticky ancestor covering ≥ 5% of the viewport, independent of the truncated inventory) and tags its controls `[overlay]` in the digest, only so the agent can tell the person what it says. There is no way to nominate a close button or Escape: a `dismiss` entry in `step_overrides` is ignored (owner, 2026-12-26). Record-time `try_dismiss` is separate (§11.1).

### Ceiling

`CONXA_MAX_RECOVERY_TIER` (1–4, default 2 for every caller since 2026-12-05). Tier A always runs. A failed run asks no AI
and sends no page anywhere; Tier B happens only when a caller raises the ceiling (the "let an AI fix it" path, LF-6).
- **4:** Tier A, then Tier B for up to two rounds.
- **3:** same as 4 (kept for compatibility).
- **Build Studio sandbox → 2** (`conxa_runtime.py`): no handoff, so a pack is judged on its own merits.

**Strict Mode** (PROD-3): a pack's `manifest.json` may set `max_recovery_tier`. The effective ceiling is `min(host, pack ?? host)` (`server.js::_effectiveRecoveryTier`) and is used for every agent-mediated decision. Status endpoints report the host baseline. Set per build via `CONXA_STRICT_MODE_MAX_TIER` (`skill_package_builder_output.py`); no Studio toggle yet.

**Observability:** `mcp_connected`, `execute_start`, and `get_runtime_status` report `max_recovery_tier`. The recovery log records `recovery_ceiling_reached`, `agent_recovery_requested` (`tier`, `round`), `agent_override_applied`/`_rejected`, `recovery_stagnant_stop`, `retry_budget_exhausted`, and the park events.

## 10.2 Recovery Artifact Delivery

Execution needs code files; recovery needs artifacts, and only on failure. So sync runs two passes and only the first gates anything.

| | Pass 1: code | Pass 2: artifacts |
|---|---|---|
| Content | `_CODE_FILES`: execution, recovery, inputs, manifest, validation, app_knowledge JSON | everything else (today `visuals/`) |
| Transport | inline base64 in the delta | one zip per skill, `POST …/skill-packs/{slug}/artifacts` |
| Timing | awaited inside `syncSkillPacks`' timeout: **the execution gate** | started in `finally`, never awaited |
| Failure | `last_sync_errors`, skill shows failed | logged only |

- **The request is the delta.** The machine POSTs the hashes it holds (`artifact_store.haveHashes`) and receives the difference, so first install and update share one path. `artifacts: [{path, sha256}]` rides the delta response, including for `no_change` skills (so old installs backfill).
- **Store** (`runtime/app/artifact_store.js`): `<CONXA_DIR>/artifacts/<sha256><ext>`, beside `skill-packs/` so version pruning can't delete shared artifacts. Content addressing gives a free delta, immunity to renumbering, dedupe, and free resume. `put()` re-hashes before writing.
- **`artifacts.json`** in the active version dir maps paths to hashes (`resolveByPath`).
- **Not rate limited** (`get_skill_artifacts` skips `_check_rate_limit`). Auth is identical. Listed in `PUBLIC_VERSIONED_WORKFLOW_SUFFIXES_POST`.
- Install-time sync passes `artifacts: false`; the first launch collects them. A pack on the legacy unversioned `sync_endpoint` gets none until republished.

## 10.3 IdentityBundle Resolution

`IdentityBundle` is the **single source of truth** for element identity: durability-ranked, orthogonality-deduplicated `IdentitySignal`s plus a scoring `fingerprint`, `stable_hash`, `frame_chain`, `shadow_path`, and `guid_like_attrs`. There's no legacy `compiled_selectors` primary path. Frame roots come only from `identity_bundle.frame_chain`: one entry per nesting level, whose signals are alternative names for that one iframe, so `resolution.js::rootCandidates` takes one per level (the first that names exactly one iframe). A pack without bundles fails fast (recompile).

**Compile** (`identity_bundle.py`, `selector_grammar.py`, `selector_score.py`, `selector_filters.py`):
- Signals use Playwright native grammar: `internal:testid=`, named-attribute CSS (`li[role="menuitem"][data-key="19"]`), `internal:role=…[name=…]`, `internal:text=`, relational `>> right-of=`.
- `durability = base_durability(engine) × survival_prior × stability_adjustments`.
- One signal per orthogonality class (test-contract, named-attr, semantic-aria, visible-text, spatial-anchor, structural).
- Gates: uniqueness-at-compile, PII binding, xpath/shadow guard, anchor quality (`is_low_quality_anchor`, ephemeral filtering).
- `stable_hash` (`stable_hash.py`): SHA-256 over tag path + sorted static attributes + AX name, with dynamic classes (focus/hover/active/animation/`is-*`) stripped.
- **Fabricated-name drop:** a role/relational signal whose name matches zero nodes in the recorded a11y snapshot (`Locator.aria_snapshot()` YAML stored as `{"aria_snapshot": …}`; `_count_role` also reads the legacy tree) is discarded (`resolves_to_nothing`). Without a snapshot it passes unverified; a capture failure is recorded once in `binding_errors`.

**Accessible name: one rule, three consumers.** `identity_bundle.py::_accessible_name`, `resolver.js::scoreCandidate` (`fpName`), and `cascade.js::a11yRecoveryName` must move together:
- precedence `aria_label → tied label → alt → title → placeholder → value_label → inner_text → label_text`; a label counts **only** for form controls (input/select/textarea/textbox/searchbox/combobox/listbox/spinbutton/checkbox/radio). "Tied" means tied by the page's markup (`label[for]`, enclosing label, `aria-labelledby`, inside the box's own shadow root too; recorder and runtime both read the showing words of one label, `label[for]` first): `label_nearby: false` on a recorded target, `label_tied` on a fingerprint. A pack built before has no `label_tied`; `resolver.js::liveName` compares it against the old order (`unlabelledName`);
- a caption only guessed from nearby text is dropped when it repeats what the box holds;
- `inner_text` only for name-from-content roles (`_NAME_FROM_CONTENT_ROLES`: button, link, heading, cell, gridcell, columnheader, rowheader, checkbox, radio, menuitem*, option, tab, treeitem, switch, tooltip), never for combobox/listbox/textbox/searchbox/spinbutton/`<select>`; dropped (not truncated) past 80 chars;
- never the HTML `name` attribute;
- trailing keyboard-accelerator tails (`Alt+C then U`, `Ctrl+S`) stripped;
- no name → no role signal (structural identity beats a fabricated name).

`_count_role` and replay's `resolve_adapter.js::roleLocator` (`getByRole({name})` without `exact`) both match names as case-insensitive substrings; ambiguity is the margin gate's job.

**Replay** (`resolve_adapter.js` + pure `resolver.js`): `signalToLocator` maps each signal to `getByTestId`/`getByRole`/`getByText`/`locator`; `gatherCandidates` pre-collects descriptors; `resolve()` walks signals in durability order. On a multi-match it scores candidates against the fingerprint and accepts the winner only if its margin over the runner-up clears `uniqueMargin` (default 0.15); otherwise it moves to the next signal. A later, weaker signal (an XPath or structural path) may break that tie only when its winner beats the tied look-alikes by the same margin; a unique test id or DOM id, the recorded `stable_hash` and the person's own choice are the only other tie-breakers, so twins at the recorded place are not picked by place (LFB-039). A test id that both compared candidates carry is left out of the margin between them only when the leader's section heading equals the recorded one and the other's does not, and never on a `destructive` step (PG-25, 2026-12-26); same-named twins that are still tied are put to a watched person by section heading (`resolver.js::placedTwins`, at most eight, answer for that run only). `stable_hash` breaks ties. **Boxes the page ties no label to (PG-59, open):** they stay ambiguous and stop the step. The descriptor carries `caption` (the tied label, else the words beside the box by the recorder's rules, one shared test) and `placeholder`, but `caption` never picks a box: tried on 2026-12-27 and removed, because the same caption can stand beside another box in another part of the page. **Date boxes known by their hint (PG-60):** a box that shows other words beside another caption is never offered for one (`notTheDateBox`), and a found date box whose hint asks for day, month and year in another order than recorded stops the step as bad input, nothing typed (`resolution.js::resolveStep`). **It never blindly takes candidate `[0]`.** A miss or ambiguity throws into the cascade. Recovery uses explicit-selector mode (`stepWithSelector`).

**Words that are the data are not identity (BUILD-101 (7)).** A captured value read as text with a digit in it ("Rs. 400") is taken out of the step's identity at compile (`compiler/content_free_identity.py`: fingerprint words, every address that names it, the hash name), so a different search still finds the same element by where it sits (its other addresses, label, section heading, role). A label-like text ("Order total") stays. A step never ends with no address. A list item the page offers as a choice ("Amelia Brown" for the typed "Amelia") gets an `entity_binding` with `match: "contains"` + `self_target`; it is inert until the person answers the `pick_match` question yes, then exactly one item holding the words must match (none or several fails closed) and that item is the element (`resolution.js`). **Found by the words beside it (MD-12, MD-14).** A value whose every address is a place on the page or the value itself takes `extract.caption`: the one run of words right beside the value ("stars", "Phone number"), before it, else after it, never a box holding more than that run, read through shadow roots and slots (`recorder/bridge.js::captionOf`, the same rule as `runtime/app/page_scripts.js::elementsCaptioned`, run against each other by `test_value_caption.py`). An empty box like the value's own between the words and the value ends the search. The recorder keeps it only when it is short, holds no digit, is not the page's title or a heading, stands only once on the page (headings and buttons aside), and names that value alone among its tag. A run refuses when the words stand twice, or when there are more elements than it checks (2000). The build drops one that holds words the person typed or clicked (a record's own name), and a re-point in Human Edit removes it. A run then looks for nothing else: exactly one visible element of that tag with that caption, or the step fails; a recovery retry by selector string goes the same way. The pack requires the engine capability `read_caption`. It also names the output. A read nothing names takes the second opinion's step meaning as its name ("read_issue_number" shows as `issue_number`, MD-10), only when every word of it is in the section heading (not the page title) or the element's class names, so a record's own name is never used. **Step identity** is separate from all of this: a step's `step_id` is written once (`conxa_core/models/step_identity.py`), so changing how an element is described moves no stored answer, edit or test result. **Address checks follow the start site:** a `url_pattern` naming the recording's start site is stamped `start_origin` and swapped for the run's actual start site at run start (`runtime/app/start_origin.js`).

Scoring (`scoreCandidate`) weighs `data_testid` > `aria_label`/`role`/name > `inner_text` (≤ 120 chars) > `anchor_phrases` > `position_hint`, with role aliases for form inputs. Weight a candidate can't possibly earn is skipped rather than counted against it: `inner_text` for option-content elements (recorded `innerText` vs live `textContent` never match), and anchors when the candidate exposes no neighbor text. Absence of agreement isn't contradiction. The margin gate is unaffected.

## 10.4 Tier A Details

**Layer 1** (`recovery.js::classifyException` → `layer1Ladder`): one deterministic remedy per error class, then one retry of the primary selector.

| Class | Remedy |
|---|---|
| stale | re-resolve |
| intercepted | dismiss-overlay (owner, 2026-12-26): only an ad frame from a known ad network is hidden; every popup, cookie banners included, is named and left for a person. See "Popups in the way of a step" below |
| out-of-bounds | scroll into view |
| not-stable | wait-stable |
| not-enabled | wait-enabled |
| verify-fail | `descend-layer2` (retrying the same action can't fix a failed post-condition) |

### Popups in the way of a step (`dismiss_patterns.js`, owner 2026-12-26)

Reactive only, after a step was blocked; never a sweep.

- **Nothing is closed by the run (owner, 2026-12-26).** No popup is closed, escaped or pressed by the run by itself, cookie banners included. The one exception is an advertisement, recognised only by structure: a frame served by a known ad network (`dismiss_patterns.js::hideAds`, `page_scripts.js::hideAds`), never by wording. The layer may hold only that frame and the bare boxes around it: a word, a picture, a background, a web component, a role or anything that can be pressed makes it not an ad. The layer is hidden, nothing in it is pressed, and anything uncertain is not an ad.
- **Every popup** (`popupInTheWay` reads it, nothing is pressed, no Escape anywhere). Watched: `run.js::askAboutBlockingPopup` asks by the popup's own buttons when they can answer it; when it is not a decision popup the request is `requires_human` and an answer without `by: "person"` is refused (`fork_pause.js`). Otherwise (a password box, more than three boxes, a delete, pay or send button, a layer the site did not mark as a dialog) `popupHandedOver` hands the page over once: the person deals with it and clicks Done, then the step runs. Unwatched, and before a step that cannot be undone: the run stops and names the popup.
- **Recorded close (`try_dismiss`).** Presses its recorded button only in the popup it was recorded on: `branch.popup` is a SHA-256 of that popup's title and text without spaces and digits (recorder `popup_seen`, `second_opinion.popup_fingerprint`, `dismiss_patterns.js::otherPopup`); the words themselves are never shipped. Another popup is left open, named in a warning, and handled as any unrecorded one when it blocks the next step. A workflow built before this has no fingerprint and closes no popup until "Build again" (an older recording has one only for marked dialogs); a notice that is part of the page is closed as before. The same holds when it shows up late (`closeLate`). Never on a sign-in or a choice, link buttons counted, nor on a popup that cannot be read (`onlyPersonAnswers`). A full-window layer that is the app itself is held to the same three checks, without its menu's buttons.
- **Sign-in popup** (`asksToSignIn`: a password box, words such as "session expired", or a "Sign in" title without a way to say no; never "create", "change" or "confirm" a password, never a password or PIN that approves one action such as a payment, which is the person's to answer on the page, and never in a workflow that signs in by itself). It ends the step as an expired sign-in (`signInPopup`), see §16's mid-run sign-in expiry.

**A renamed element heals only when its new name keeps a word of the old one (EXEC-28, owner decision 2026-12-06).** When every recorded signal is dead, `cascade.js::recoverByLandmarks` looks at every element of the recorded kind and takes one only if it shares a landmark (heading, nearby words, test id) and clears the usual score and margin. `resolution.js::landmarkFingerprint` now keeps the old name as `recorded_name`, and `resolver.js::slightRename` refuses a candidate whose name shares no word of 3 or more letters with it, and any name that reads as a step that cannot be undone when the old one did not. "Show details" becoming "Show all details" heals; "Show details" becoming "View breakdown", or the only other button in the section ("Close my account", "Delete report"), stops the step. An element with no name at all (an icon) keeps the landmark-only rule. Since 2026-12-06 (owner OD-2) a rename is no longer healed silently: the landmark and a11y stages hand the candidate back as `step._doubt` and the run asks (watched) or stops with `element_changed` (unwatched); once a person has chosen it, the saved answer lets later runs, scheduled ones included, act on the new name.

**Layer 2:** a11y re-probe, transient retry, re-hover-then-retry (walks `handler_hints.hover_chain`), dialog scope (`[role=dialog]`, `[role=alertdialog]`, `[aria-modal=true]`, `.modal`, with the same selector). No Layer 2 stage may act on an element it hasn't verified is the recorded one: every retry, Layer 1's included, resolves the recorded identity through the scored matcher (`resolveStep`), never by "the one element this address matches" (MD-44, EZ-98, 2026-12-24). Dialog scope runs only when the page-wide look settled on no element (a miss or a tie). A stage that searches by other signals carries the recorded ones, so the 0.90 changed-name rule always compares the recorded words, those over 80 characters included; the first try compares those too, for every step except one that reads, types or scrolls (owner, 2026-12-24, EZ-101): a watched run asks, any other run stops. Both sides are cut at 120 characters; when a run input or a run date moved the cut, a step that can be undone is compared up to the shorter one. A row bound to an input is not compared, unless the person said "always the same one" (the binding is then not in force). A step with no recorded signals is not recovered.

**Re-verify:** every remedy that re-runs the action goes through `recoverWithSelector`, which re-runs `verifyStep` when the step has a required assertion. Success counts only if the post-condition holds again.

**`repair_event`:** on any recovery success the runner emits step id, tier, method, score/margin, `stable_hash`, app-version fingerprint, and drift hint. Ephemeral telemetry only; the pack isn't mutated (§10.7).

**Native dialogs:** a pending `alert`/`confirm`/`prompt` blocks the whole renderer. `recoverStep` refuses to start while `ctx.dialogQueue` is non-empty and fails the step naming the dialog. Normally the one-step lookahead (§9.5) prevents this.

**No unbounded `page.evaluate()`.** Playwright gives `evaluate` no timeout, and the deadline watchdog only checks between operations. Route calls through `page_eval.js` (`evalOn`/`withDeadline`). This is wired into `gateLocator` and `failure_response.js::gatherInventory`; remaining call sites are tracked under TODO.md EXEC-29.

## 10.5 Virtualized Lists: Scroll Until Found

Virtualized grids (AG Grid, react-window, TanStack Virtual, Angular CDK) render only visible rows, so a far row looks like `entity_not_found` or `resolve_miss`.

- **Detect (compile, advisory):** `compiler/virtualized.py::detect_virtualized_container` walks the recorded ancestors for a library class marker or inline overflow + fixed-height style (`aria-rowcount`/`aria-setsize` corroborate only, since `outer_html` is truncated at 2000 chars). A hit sets `handler_hints.virtualized_container`.
- **Resolve (runtime):** `resolution.js::maybeScrollForVirtualization` runs inside `resolveStep` before a miss becomes terminal. Container: the compiled hint → `entity_binding.container_selector` (heals old packs) → the dominant scrollable element, but only for `control_kind === "choice"`. Scrolling uses `page_scripts.js` (`scrollVirtualContainerStep`, `scrollDominantScrollableElement`) via `page_eval.js`.
- **No second loop:** `withLocator`'s PRIMARY retry (~120 ms) re-enters `resolveStep`; the container stays scrolled, so the search sweeps. At the bottom, one reset to top. Re-query uses compiled identity, never DOM index.
- **Budget:** the deadline is extended once (`CONXA_VIRTUAL_SCROLL_BUDGET_MS`, 15000) only when an evidence-grounded pass ran and nothing was acted on (`mayHaveActed` unset). `CONXA_VIRTUAL_SCROLL_MAX_PASSES` 40. `CONXA_VIRTUAL_SCROLL=0` disables it.
- Zero-token, pre-cascade. A scroll-resolved step emits `tier_ok` with `virtualScroll: true`, so it isn't mistaken for drift.

## 10.6 No-Recovery Steps

The compiler writes `no_recovery_block` on steps that are never retried:
- `frame_enter`/`frame_exit`, `tab_open`/`tab_switch`/`popup`: structural markers (the switch already happened);
- `browser_back`/`browser_forward`: history navigation;
- `if_present`/`try_dismiss`/`wait_for_one_of`: best-effort by design (§11.1).

At runtime the step kind decides; the runtime doesn't read `no_recovery_block` or `recovery.max_attempts` (the Copilot's capability manifest says so, §7.4).

## 10.7 Drift Flywheel (admin-gated)

`repair_event`s ingest with telemetry and aggregate into `GET /api/v1/tracking/{workspace_id}/drift` (`_drift_review_queue`), keyed by (workflow, version, step), marked `needs_review`. Pre-execution `drift_detected` events aggregate as `pre_exec` (`_pre_exec_drift_queue`). **Detection is automatic; publishing a fix is always an explicit admin action.** Nothing is re-signed or pushed automatically.
