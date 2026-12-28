# TODO — Conxa Project Backlog

The one backlog for Conxa. Direction: [`docs/archive/design/Positioning-Local-First.md`](docs/archive/design/Positioning-Local-First.md) (what Conxa is: teach by showing, run locally, rules not guesses, ask don't guess, one app). Read top to bottom: the first section is what is being built now.

**The order:** **Local-first plan** is the 90-day plan from the positioning. **PILOT** is finished before the first pilot customers use Conxa. **LAUNCH** is finished before the public, paid release. **LATER** waits until the plan works (Horizon 2/3, enterprise, scale). Inside each tier the items are ranked: do the top one first.

Each item keeps its `ID`, `Category:` and `Complexity:`, so you can search by ID prefix (`BUILD-`, `EXEC-`, `RT-`, `CLOUD-`, `AUTH-`, `PROD-`, `UPD-`, `TEST-`, `LF-`). IDs did not change, so cross-references still resolve.

**Stripped 2026-12-06.** Everything that belonged to the retired pieces (Conxa Execute, the per-company installer, the outside-AI-agent connection), to automatic AI at run time, or to platform and enterprise strategy was moved to [`docs/archive/TODO-2026-12-06-before-local-first.md`](docs/archive/TODO-2026-12-06-before-local-first.md), with the reason for each. Nothing was rewritten; kept items are word for word. The full old file is also in git history (commit `364c4bad` and earlier).

**Related docs:** [`docs/Security.md`](docs/Security.md) (security gaps, SG-xx), [`docs/PRD.md`](docs/PRD.md) §16 (owner decisions), [`Done.md`](Done.md) (finished items).

**Done items:** cut the item out of this file and file it in [`Done.md`](Done.md) (see `CLAUDE.md`), then adjust the count below. Newly found work goes in the tier where it belongs, ranked by how soon it must be done.

**Complexity legend:** S = hours. M = ~1-3 days. L = ~1-2 weeks. XL = multi-week, likely needs its own sub-plan.
**`[DECISION]`** marks items that need a maintainer/founder answer before engineering work can be scoped.
**`[UNVERIFIED]`** marks items sourced from research that were not individually confirmed against current code; check before starting in case it already shipped.

---

## Progress Dashboard

Counts are still-open items only.

| Tier | When | Remaining |
|---|---|---|
| Local-first plan (LF-1…LF-10, MAC-1, MAC-2) | Now | 11 |
| PILOT — P0 · Must fix | Before pilot | 1 |
| PILOT — P1 · Should fix | Before pilot | 27 |
| PILOT — P2 · Verify live & polish | Before pilot | 44 |
| LAUNCH — P1 · Required | Before launch | 9 |
| LAUNCH — P2 · Should have | Before launch | 46 |
| LATER | After the plan works | 20 |
| **Total** | | **158** |

---

## Local-first plan (opened 2026-12-05)

Direction: [`docs/archive/design/Positioning-Local-First.md`](docs/archive/design/Positioning-Local-First.md). Every phase must leave the app working end to end on Windows and Mac. Do them in order; LF-4 and LF-5 can run side by side after LF-3.

- **LF-1 Sign-in sync, then delete the retired installer, Execute app and agent connection.** Complexity: XL. Done when released workflows reach a group member on a second computer by signing in; nothing refers to the retired pieces.
  - Done 2026-12-05: sign-in sync and the My workflows page; the Execute app, the per-company installer (Studio, cloud, dashboard, build job), the shared company sync key, the `/api/tracking/{company}/events` alias and the outside-AI-app hookup in the engine are deleted. Checked end to end on one Windows computer against a local cloud with the new engine code.
  - Done 2026-12-06: public website docs rewritten for one app; terms and privacy re-issued as version 2026-12-06 (everyone accepts again); Execute seats, grants, the context switcher, the Execute client header and `white_label`/`distribution` plan limits deleted; chat now bills as the Running AI in the shared AI credits.
  - Left: check on a second computer and on a Mac; ship a new engine host release (the host still knows the old register command; set `CONXA_STUDIO_VERSION` to a release built after the download-name change). Older EXEC items, MAC-3, MAC-4 and installer BUILD items are obsolete.
- **LF-3 One app: Build Studio becomes Conxa, with a run-only view, on Windows and Mac.** Complexity: XL. Done when a person who only runs workflows can download, sign in, run and see history on both.
  - Done 2026-12-05: the app is named Conxa on screen and in the installer; run-only people get My workflows with sign-out; results show saved files and warnings; the last 50 runs are listed. Measured: the app's background process idles at about 64 MB, so loading building tools lazily was not done.
  - Left: try it on a real Mac and a fresh Windows profile (download, sign in, run); an in-app browser panel that follows a run (today the run opens its own browser window); measure whole-app memory while running.
  - Done 2026-12-06: download file names now say `Conxa-Setup-<version>` / `Conxa-<version>-<arch>`.
- **LF-4 Admin AI settings (Building AI and Running AI) and the local chat model.** Complexity: XL. Done when each setting works with Conxa's AI, company keys and a company local model, with no quiet fallback.
  - Done 2026-12-05: Building AI and Running AI settings in the dashboard (replaces Azure-only BYOK), direct calls from the computer, proxy refusal, video skip-or-allow, "Test this model" in the app, audit entry on change.
  - Done 2026-12-06: chat on each computer (pinned llama.cpp and model, hash-checked, 12 GB or more, admin picks the fallback); company gateway tickets (SG-32); the Running AI can be tested and its reply shape is forced when it passes; every finished AI job is recorded in the audit trail; the pricing page no longer sells own-AI as Enterprise-only.
  - Left: run `scripts/local_model_bakeoff.py` on real hardware and pin the winner; try a real company model and a real gateway.
- **LF-5 Audit trail: per-workspace, never editable, with run entries.** Complexity: L. Done when who built, approved, released and ran each workflow can be filtered and cannot be changed.
  - Done 2026-12-05: one append-only trail per workspace, run entries from usage reports, filters on the Audit page.
  - Done 2026-12-06: each finished AI job is recorded (which AI, model, call count); the trail is read a month at a time with "Show older".
  - Left: the per-workflow "approve AI fixes automatically" switch (moves to LF-6, where it first does something).
- **LF-6 Ask during a run, and the failure choice (let an AI fix it, or record again).** Complexity: XL. Done when a watched run asks, an unattended run stops and alerts, and an AI fix reaches others only through the admin.
  - Done 2026-12-05: a watched run puts a popup decision to the person in the app and continues from the answer; a scheduled run that stops shows a desktop notification.
  - Done 2026-12-06: ask which of 2–3 tied options was meant (watched runs only), saved per workflow; strict picks count steps after a loop; a question never answered is recorded; email alerts for stopped scheduled runs (Resend, once an hour, admin switch).
  - Done 2026-12-06: the cloud half of "Let an AI fix it": steps built by code from the AI's actions, a guarded route that stores a fix as a new version, admin approval or the per-workflow automatic switch, audit (SG-33).
  - Left: ask on a tied element and on a failed step; the engine path that lets the AI drive the parked failed run and the in-app consent and failed-step card; "Record again" from a failed run and "Tell the owner"; the builders' "Changed by an AI fix" label; verify a Resend sending domain; try the Mac notification on a Mac.
- **LF-7 Chat on the Running AI.** Complexity: L. Done when chat never receives run results and a small model can only produce a valid tool call.
  - Done 2026-12-05: chat box on My workflows with a fixed menu (list, status, run, schedule) checked by code, never sent run results (tested), says where messages go; schedules listed and removable. Fixed: the packaged engine could not start the scheduler.
  - Left: a new engine host release (it must bundle the MCP client, or scheduled runs fail); try with a real model, including a small local one; force the reply shape with a schema where the model server supports it; rename the old Execute chat meter.
- **LF-8 Running from a list.** Complexity: L. Done when a spreadsheet runs one row at a time from a saved, confirmed column match.
  - Done 2026-12-05: CSV or Excel list per workflow, saved column match, AI suggestion on request, all rows checked first, one at a time with stop, never repeated after a crash, results file.
  - Done 2026-12-06: AI-suggested and confirmed date and number readings; stop at once on a website fault; scheduled lists from a folder (the scheduler starts the app's backend, needs the new engine host release).
  - Left: try with a large real list; confirm the packaged backend starts without a window on Windows and Mac; let the AI convert values no reading can (gap G5; currency marks and Indian grouping are read since 2026-12-06).
- **LF-9 Rules, the 50-workflow test set and failure types.** Complexity: XL. Done when a nightly scoreboard exists and each new rule has fixture tests. Also: the company permission for sending the shape of an unplaced popup or a redesigned page (not sent since LF-2, so the dashboard's popup counts and missing-item names stay empty).
  - Done 2026-12-05: near-match pick rules with the safety pattern and fixture tests; a kind on every failed run and the known share on the Audit page; the scoreboard runner.
  - Done 2026-12-06: saved picks; strictness across loop ends; the rules (dates and numbers in the site's shape, table row across pages, page ready, cookie notices, download arrived) written and tested as pure code; new kinds; weekly trend on the Audit page; the admin's consent switch; the five scoreboard numbers; the test-set folder and nightly scripts.
  - Left: wire the new rules into step execution; report the page shape of unknown failures once consent is on; record the ~50 test workflows and run them nightly on a Windows machine, a Mac and an 8 GB laptop.
- **LF-10 The 8 GB rule.** Complexity: M. Done when idle under about 300 MB and a run under about 1 GB, measured on Windows and Mac.
  - Done 2026-12-05: runs at below-normal priority; one scheduled run at a time with a queue that drops nothing; missed runs announced; peak memory per run on the scoreboard.
  - Done 2026-12-06: one queue across the app and scheduled runs (a shared turn lock), the waiting list survives a restart, and the scheduler starts at login for the account's own folder (needs the new engine host release to take effect).
  - Done 2026-12-06: a recorded copy step no longer leaves the person's clipboard changed; idle engines stop after 2 minutes; `scripts/measure_memory.py`; the run-follow pane is expected to work through the inherited panel settings (not yet seen running).
  - Left: measure on an 8 GB Windows laptop and an 8 GB MacBook Air with `scripts/measure_memory.py`; idle memory under 300 MB; unload building tools when idle; confirm the run-follow pane opens for a My workflows run.
- **MAC-1 First real-Mac test.** Everything Mac-specific was written on Windows and is untested on a Mac. Ravikant tests record, test run and publish on 4-5 workflows; fix what he finds. Watch the first Keychain prompt, the sign-in return to the app, the title bar, and the CI Mac jobs (`test-mac`, `build-studio-mac`, `build-conxa-runtime-macos`).
- **MAC-2 Apple account.** Buy the Apple Developer account, make the two certificates and the notarization key, add the secrets listed in the Mac plan. Until then Mac builds are unsigned (right-click, Open).

## PILOT — P0: Must fix before any pilot customer touches it (1 remaining)

Things that corrupt a workflow without telling anyone, stop releases and updates from reaching customers, mix up accounts, or break the Record → Compile → Test → Publish → Install → Run loop. Fixes first, then the full test passes that prove them.

### SHIP-1 — Build Studio's dependency manifest is hand-maintained and can silently disagree with what CI actually published

- **Symptom seen 2026-09-20:** an app layer published as `app-v3.2.1` never reached Build Studio. Studio checked on every launch, downloaded the zip, failed the checksum, discarded it, and stayed on `app-v3.1.12` — silently, forever.
- **Cause:** `GET /api/v1/updates/deps-manifest` (`conxa-cloud/backend/app/api/updates_routes.py:169`) — the only update source Build Studio reads — is composed from import-time env vars (`CONXA_APP_VERSION`, `CONXA_APP_BUNDLE_SHA256`, `CONXA_HOST_VERSION`, …) that a human sets on Render. CI never writes them; CI POSTs the real version + digest to `/admin/component-versions/conxa_app`, which feeds the KV store behind `GET /api/v1/manifest.json` and the two deprecated shims. Two sources of truth for one artifact, only one machine-written, and nothing checks that they agree. The version had been copied across; the digest was from an earlier build of the same tag (the workflow re-uploads with `--clobber`, and JS obfuscation is not byte-reproducible).
- **Fix (~20 lines, not done):** have `deps_manifest()` read `_component("conxa_app")` / `_component("conxa_runtime")` through the existing `_component()` / `_file_url()` / `_file_sha256()` helpers that `runtime_app_manifest()` (`updates_routes.py:371`) already uses, falling back to the env vars only when KV is empty. Then publishing a release updates Studio automatically, the same way it already updates the runtime self-updater.
- **Also:** `SHIP-GUIDE.md:356` reads "Nothing promotes automatically the way conxa-app/conxa-runtime do" — true for the runtime self-updater, false for Build Studio. Correct it in the same pass.
- **Partially mitigated 2026-09-20:** the Studio no longer hides the failure (`App.tsx` renders the dep error instead of dismissing the banner), so a future mismatch is at least visible. The drift itself is untouched.

---

## PILOT — P1: Should fix before the pilot (27 remaining)

### BUILD-122 — Left open from the 2026-12-04 QA run (fixed parts in `docs/archive/testing-history/QA-Test-Plan.md` section R)
Category: Build Studio / Runtime · Complexity: M
- BUG-030: a date picked by mistake and then overwritten still becomes an input; a click with no effect is not yet asked about (owner decision 2026-12-05).
- BUG-010 and the slow test start in BUG-012: need timing evidence from a real run.
- BUG-004: check the workspace's trial start date. BUG-019: owner sets the Render and GitHub secrets.
- Live checks on real sites for BUG-008, 014, 022, 024, 026, 027, 028, 029, 031.
- **Done when:** each has a test or a seen live result.

### CLOUD-30 — The live website says things that are untrue or broken (found 2026-11-26)
- **Update (2026-11-29):** fixed in `1bb8b5a6`, `5a7642f5`, `681c8df5`; booking stays by email (owner decision). Stays open until `main` is pushed and the site is deployed.
- **Category:** Cloud / Frontend / Legal
- **Description:** Found while planning the homepage redesign (`docs/archive/design/Homepage-Strategy.md` §1). (1) The homepage "Book a demo" button links to the video; there is no booking tool. (2) `SUPPORT_EMAIL` is `noreplay@conxa.in`. (3) The privacy policy does not say that every recording video is uploaded and processed by TwelveLabs (`docs/Security.md` SG-21), nor name the decision model (SG-26), while the homepage says "Your data does not go to Conxa". (4) The self-repair picture shows a repair Conxa cannot make without AI (see EXEC-28). (5) The pricing page says Free is "forever" (it is a 30-day trial), shows 2M Starter AI credits (the backend gives 2.5M), and its model wording does not match the sample production settings. (6) The homepage claims "any software" and "any agent" and never says Windows.
- **Why required:** a pilot customer or their security reviewer can catch (3) and (4) in the first meeting; (1) and (2) lose leads.
- **Dependencies:** (3) needs founder/legal wording; do it with PROD-17.
- **Complexity:** S–M.
- **Success criteria:** the booking button books; a monitored support address is shown; the privacy policy names the video upload and the outside processors; no sentence on the site goes beyond `docs/archive/design/Homepage-Strategy.md` §2.

### BUILD-119 — Practice demos: what BUILD-118 and BUILD-120 left open (2026-11-27)
- **Category:** Builder / Cloud
- **Description:** Left for a person at the machine (no code change can close these). (1) Recapture all four bundles on a machine with nothing saved: empty `answer_memory.json` in the Studio data folder, run Studio with `CONXA_PRACTICE_CAPTURE=1`, record each demo, copy `sessions/<id>/practice_capture.json` into `conxa_compile/practice/replays/<demo>.json` (no script does the copy), then check each `answerHint` in `lib/tourScripts.ts` against the questions actually asked. The bundles were captured on a machine whose saved answers held other work, so a clean machine may ask one question more or fewer (billing asked "Which orders should go on the invoice each time?" in a second run, so its hint names it). (2) Not run live: the sign-in step's Ctrl+L (unit-tested only, `browser_panel.test.js`). A recording that differs from the demo by more than a drop-down or date-box variation gets no stored answers and falls back to the code's own wording, so the questions can differ from the hint; the hints say "if you are asked". (3) The sign-in step of the tour is locked only by the browser panel (no shortcuts, no popups); the page itself is the real sign-in form. (4) Swapping the order of two events was checked by unit tests only (`test_practice_replay.py`). (5) Redo a bundle whenever a model prompt changes (`timeline_understanding`, `workflow_review`, `clarify_question_copy`, `compile_recap`); nothing detects a stale bundle. (6) The dev cloud backend stopped answering twice in one session after long video work (port still open, no replies); not reproduced. Read-only look found no blocking call on the event loop (`/analyze` is async over httpx; the LLM routes are plain `def`, so their `time.sleep` in `router.py` ties up a worker thread, not the loop); suspect the worker-thread pool filling up, unverified.
- **Dependencies:** BUILD-118, BUILD-120 (done).
- **Complexity:** S.
- **Success criteria:** on a machine with nothing saved, all four demos ask exactly the questions their hint names, compile offline, and no escape works.

### EXEC-29a — Hover-reveal steps still fail at live replay despite recorder + handler support
- **Category:** Execution & Recovery
- **Description:** Found 2026-09-03 running the `03-ONE-WORKFLOW-RUNBOOK.md` mega-workflow (Segment D, `the-internet.herokuapp.com` `/hovers`). The hover-then-click step did not replay reliably — even though the recorder has captured hover reveals correctly since the 2026-08-26 fixes (see `FIX.md`) and the runtime has real handlers (`runtime/app/handlers.js`'s `hover`; `runtime/app/locators.js::walkHoverChain`; `cascade.js` Layer 2 re-hover). The specific failure mode wasn't captured with `events.jsonl`/`recovery.log` evidence this session — that's the immediate next step before root-causing. `research-analysis/05-reliability/architectures/hover.md` documents theoretical hover-then-click gaps (hover context lost on recovery, no re-hover-then-retry) as a starting point, though `walkHoverChain`/`cascade.js`'s Layer 2 already appear to implement a re-hover retry, so that doc may be stale relative to current code and worth re-checking against `git log` before trusting its gap list. (This item used to be filed jointly with the native-JS-dialog half of the same repro — see the resolved dialog entry below, split out 2026-09-04 once the dialog half's root cause turned out to be unrelated: a record-time event-ordering race plus a replay-time deadlock, neither of which touches hovering.)
- **Why required:** hover-revealed menus are an ordinary UI pattern, not an edge case — the-internet's `/hovers` is literally the reference example — so any real workflow touching one can't currently be trusted to replay clean.
- **Business value:** hover-revealed menu items are common in admin/back-office UIs, a core target segment.
- **Technical value:** closes a live-verified gap between "the plumbing exists" (recorder, compiler, runtime handlers) and "it actually works end to end."
- **Dependencies:** needs a fresh minimal repro (record + replay against `/hovers` alone, not buried in a 100-step take) with `events.jsonl`/`recovery.log` attached before root-causing.
- **Suggested order:** next mega-workflow re-run — reproduce in isolation first.
- **Complexity:** unknown until reproduced — S if it's a timing/pacing issue, M if it's the hover-chain logic itself.
- **Success criteria:** `the-internet.herokuapp.com`'s `/hovers` (hover avatar → click "View profile") replays clean at zero LLM tokens, both in isolation and inside the full mega-workflow take.

### BUILD-32 — Compile asks the reviewer a few clarifying questions instead of silently guessing (remaining slice)
- **Category:** Builder
- **Status (2026-10-18):** the machinery and the first five question kinds shipped with BUILD-39 (`conversation/clarify.py`, `handlers/compile_flow.py`): file upload (ask each run vs. fixed path), a step that can't be undone (confirm first), typed values (fixed vs. input), recorder-flagged pop-ups (always dismiss vs. one-off), and "how do we know it worked" (makes an existing compiler-written text/URL/state check required). Cap 5, one at a time, never blocking, answers only through existing gated mutations, questions stored in `clarify.json` so an unanswered compile is byte-identical.
- **Update (2026-11-29):** `9ff190ec` made date and pick answers work and added the typed-answer fallback for tick-lists; row-style stays text rows only. Re-check (a) below against the code before building.
- **Still open:** (a) the **row-style** question ("always the 3rd row, or the row matching its text?") — its answer changes the step's target, so the choices must be selector options `IdentityBundle`/`selector_grammar.py` already produced; needs an API that lists them per step; (c) "**if the item is missing**" (stop and report vs. pause and ask) — needs a step kind that fails or branches on an absent item, which doesn't exist; an `ai_review` after the failing step can never run.
- **Complexity:** M for (a)+(b); (c) needs runtime design.

- [ ] **BUILD-78 — left open (the wording moves are in `Done.md`).** Not yet run: `scripts/eval_understanding.py` (needs a live key) to compare prompt version 3 vs 5 on real recordings, and to count how often `machine_words` / `ungrounded_name` fire; if the retry rarely fires, the `_VALUE_PROMPT` / `_FALLBACK_PROMPT` wording tables can shrink further.

- [ ] **EXEC-56 — the 2026-11-13 "Github to Drive Handoff" test (run `r_mwf6plw4_ox6fo`) passed although no file reached Drive; the missed upload itself is not explained yet.** The false "Done" is fixed (proof now needs a witness that can say no; see TRD "A witness must be able to say no"), but WHY the file never arrived is open. Leading hypothesis (unproven): Drive opened its own file picker on the click before the upload, `server.js:1990` discards every `filechooser`, and `setInputFiles` then hit a hidden `<input type=file>` found by a structural selector. Settle it before building anything: rebuild the app layer, re-run the test with the evidence notebook's request list, the element `setInputFiles` hit (`isConnected`, `accept`, `multiple`) and whether a `filechooser` fired on step 9's click. Then decide between answering the chooser the opener launched (EXEC-55) and something else. Expect the re-run to say "Couldn't confirm" now, not "It works".

### BUILD-25 — Compile-time semantic pass: one model layer for the edge-case families hand-written rules keep losing to
- **Category:** Builder
- **Status (2026-09-10):** stages (a), (a2), (b), (b2), (c), (d) and (e) are done; only (f) is open. **2026-11-29:** (f) `group_steps` is built (`aa9adc00`, `test_group_steps.py`); still open: a before / after eval number and per-kind model routing.
  - **Shipped —** the reviewer edit log (`editor/edit_log.py`, one JSON line per changed field under
    `data/skills/{id}/edits.jsonl`, keyed on the new `compiler/step_key.py` identity key, never
    `step_index`); the eval harness (`conxa-cloud/scripts/eval_suggestions.py`); the second
    whole-workflow LLM call (`llm/workflow_semantics.py`, sited after `_deduplicate_input_bindings`
    and `_build_compile_report`, gated by `SKILL_LLM_SEMANTIC_SUGGESTIONS_ENABLED`, sharing the new
    `llm/llm_cache.py` that `workflow_intent.py` was migrated onto) deciding `rename_binding`,
    `parameterize_literal`, `suggest_optional`, `label_phase`, and now (stage d) `suggest_assertion`
    and `flag_noise`; the payload improvements of stage (b2) — uncertainty routing off the per-step
    `confidence` the report already computes, plus sibling-workflow binding-name context; and, in
    place of (c), the applier (`compiler/second_opinion.py`) that **writes those findings onto the
    compiled steps**. Shapes are documented in `docs/TRD.md` §7.1/§7.3 and `docs/Backend-Schema.md`
    §3.9/§3.9a/§3.10.
  - ~~**(c) Human Edit accept/reject UI**~~ — **dropped 2026-09-09.** The pass now applies its
    findings instead of offering them, and Human Review is itself the gate: a reviewer opens the
    workflow, sees `sender_email` rather than a chip offering to rename `email_2`, and edits a wrong
    call the same way they edit any other compiler output. Nothing in the renderer marks a
    second-opinion change — no badge, no pane, no provenance. **Zero renderer files changed.** What
    this cost is written down in "Risk / the line that moved" below, because it is not free.
  - ~~**(d) `suggest_assertion` and `flag_noise`**~~ — **done 2026-09-10.** `suggest_assertion`
    additively appends one advisory (`required=False`) assertion, restricted to
    `text_present`/`text_absent`/`url_changed`/`url_pattern`/`state_changed` (never a selector-bearing
    type — that `target` is a raw Playwright selector this pass may never write) and grounded in text
    that already appears somewhere in the workflow's own payload, never invented. `flag_noise`'s
    destructive-kind question resolved as **archive, not delete**: the step is removed from what ships
    but its full data is saved under `compile_report["archived_steps"]` (`compiler/second_opinion.py::
    archive_flagged_steps`) so it can be restored later — never a silent, unrecoverable loss of a
    step's IdentityBundle. Gated on the recorder's own `post_condition.classified_effect == "none"`,
    never the model's opinion alone.
  - ~~**(e) a reader for `label_phase`**~~ — **done 2026-09-10.** Wired into the Tier B recovery
    prompt only (`runtime/app/failure_response.js::phaseHintBlock`, fed by `handlers.js::
    enrichStepsWithRecovery`'s `_phase`) — the smallest real consumer, since the agent-recovery
    payload already carries full step data. The other three listed consumers (BUILD-27 skill
    descriptions, BUILD-26 review triage, EXEC-32 `resume_from`) remain separate, untouched backlog
    items.
  - **Open —** (f) `group_steps`, deliberately last because it carries the steps↔events alignment
    risk described below.

- **Description:** several compiler passes have converged on one failure shape — a hand-written rule
  with hand-tuned constants that works on the recordings it was written against, breaks on the next
  unfamiliar widget or page, and leaves the difference for a human to fix in Human Review. Adding
  another constant or another branch has stopped paying, because in every case the rule is not too
  *simple*: it is looking at **too little of the recording to decide correctly**. The fix is one
  compile-time model pass that sees the whole workflow at once and emits *suggestions*, leaving every
  existing deterministic pass exactly where it is.

  **The six problem families.** The first four were found together; families 5 and 6 were added
  2026-09-09 and are the same shape, so this list is explicitly not assumed complete.

  1. **De-duplication and leftover noise.** `conxa_compile/pipeline/dedupe.py` has three rules — drop
     a `focus` superseded by an action on the same element within `_FOCUS_LOOKAHEAD = 3` events;
     collapse the click/type noise bracketing a `select` within `_SELECT_NOISE_LOOKAROUND = 2` events
     either side; drop consecutive identical scrolls. Both lookaround constants were derived from a
     single react-datepicker recording (that file's own docstring says so). Anything outside those
     three shapes — a stray click that opened nothing, a mis-click and its correction, an accidental
     scroll-then-scroll-back — survives into the compiled workflow for a reviewer to delete by hand.
     The recorder already captures the evidence needed to judge this (`state_change.dom_diff`,
     `post_condition.classified_effect`, including the literal value `"none"`) and no pass currently
     reads it for noise removal.
  2. **Hardcoded values that should be variables.** `conxa_compile/compiler/input_binding.py` walks a
     fixed ladder — `label_text` → `placeholder` → `aria_label` → value regex (email, phone, URL, ISO
     date, digits) → `semantic.input_type`. Every signal on that ladder is **local to a single
     field**, so at the moment it names a field it cannot see any other field in the workflow. Two
     email inputs therefore cannot become `sender_email` and `recipient_email`; they collide, and
     `build.py::_deduplicate_input_bindings` papers over it with `_2`, `_3`. Separately, a typed value
     the ladder finds no name for stays frozen as the literal recorded text — a customer name, an
     amount, a reference number — and the reviewer must notice and bind each one by hand. Deciding
     *whether* a value should vary at all requires the workflow's purpose, which no field-local signal
     carries. **This is the clearest case of the six: no additional local rule can fix it, because the
     required information is workflow-global.**
  3. **Date pickers, and too many of them.** `conxa_compile/compiler/date_picker.py` is 378 lines
     handling one widget family, and its docstring enumerates the vendors it was built against (MUI,
     react-datepicker, flatpickr, Ant Design, jQuery UI). That enumeration is the tell: widget #6
     needs a code change and a release, and until then a reviewer stitches raw day-cell clicks
     together by hand. Two live instances are already tracked as **COMPILE-1** (an orphaned raw
     day-click when the same field is picked twice) and **COMPILE-2** (`_findAnchoredField` misses
     react-datepicker's DOB field, silently degrading `typed_first` to `grid_only`). Both are real
     bugs; neither is the last of its kind.
  4. **Hover-step noise.** Hover capture is gated three ways and still over-produces: `bridge.js`'s
     smart-hover path is opt-in per recording, waits a `hover_dwell_ms = 400` dwell, and diffs a
     before/after actionable-element signature (limits 160 / 60 / 80) to decide whether the hover
     revealed anything; `pipeline/run.py::_drop_non_actionable_hover_events` then drops any hover
     whose bounding box is under 2px. What survives is still noisy, and the consumer makes it worse —
     `compiler/action_semantics.py::detect_hover_precondition` inspects only the **immediately
     preceding** event, so a mouse traverse that fires several hovers before a click contributes one
     hover-chain hint and leaves the rest as standalone steps. Related to but distinct from
     **EXEC-29a**: that is hover-reveal steps failing at live replay, this is a recording that
     contains steps which were never intentional.
  5. **Optional and stochastic steps — the cheapest family, and the one shipped first.** The recorder
     already classifies steps it saw behave non-deterministically: `build.py` (~line 1545) carries
     `optionality == "stochastic"` and the recorder's `branch_hint` onto the step **advisory only** —
     it changes no compiled behaviour, and only a human confirming in Human Edit
     (`editor/workflow_mutations.py::confirm_optional_interstitial`) turns it into a real
     `try_dismiss` branch. So a hint stream already exists with no automated judgment behind it, and
     the human approval gate already exists too, which makes this the one suggestion kind needing no
     new approval UI. The decision is workflow-global by nature: *"this consent banner appeared in 1
     of your 3 recordings of this app and never after login — almost certainly optional"* is not
     something a field-local or single-recording rule can conclude.
  6. **Assertions whose real post-condition lives downstream.** `compiler/validation_planner.py` plans
     a step's success condition from FINAL_INTENT plus policy plus state diff, all evaluated at that
     step. But a step's true post-condition is frequently only visible later: if step 13 clicks
     something that exists only after step 12 saved, then step 12's real assertion is *that element
     appearing*. A per-step planner structurally cannot see it. Overlaps **BUILD-26**'s
     assertion-coverage audit, which is the review-time half of the same gap; this is the
     compile-time half, and the two must share one suggestion format.

- **What the pass writes.** `llm/workflow_semantics.py` decides; `compiler/second_opinion.py`
  applies. Each finding is `{step_key, kind, current, proposed, why}`, and the ones actually applied
  are recorded in `compile_report["second_opinion"]` as an audit trail for the compile log — nothing
  in Human Edit reads it. The four live kinds map onto exactly four surfaces of a compiled step:
  `input_binding`, `{{placeholder}}` tokens inside `value`, `phase`, and the `try_dismiss`
  `branch`/`intent`/`recovery`. Never `target`, `identity_bundle`, `compiled_selectors`,
  `validation`, or the frame/tab chain.

  | Kind | Solves | Risk if wrong | Status |
  |---|---|---|---|
  | `suggest_optional` | family 5 | a required step becomes a best-effort branch; no un-confirm command, so undoing means editing the step back by hand | applied (b/c) |
  | `rename_binding` | family 2 | a worse name, edited at review | applied (b/c) |
  | `parameterize_literal` | family 2 | a spurious input the shipped skill demands of the end customer, edited at review | applied (b/c) |
  | `label_phase` | cross-cutting (see below) | none — advisory only | written (b/c); read by the Tier B recovery prompt (e) |
  | `suggest_assertion` | family 6 | none — always advisory (`required=False`), never a selector type | applied (d) |
  | `flag_noise` | families 1 and 4 | none — archived, never a silent unrecoverable delete | applied (d), archive-not-delete |
  | `group_steps` | family 3 | **steps↔events desync** | open (f), deliberately last |

  Two of these need their reasoning stated rather than inferred:

  - **`group_steps` is last because grouping implies collapsing.** It *labels* a run of steps as one
    semantic unit so the existing `collapse_date_picker_runs` executor knows where to look, instead of
    teaching the collapse pass about a sixth vendor. But collapsing touches the steps↔events 1:1
    alignment that `date_picker.py` and `upload_binding.py` both depend on, and that has already
    produced one silent desync bug (**BUILD-22** / **BUILD-23**).
  - **`label_phase` is worth its own kind for what it unlocks elsewhere.** Every step in a compiled
    package is currently equal. A model with the whole workflow in view can label runs of steps as
    *login / navigate / act / verify / cleanup*, and that one annotation feeds four things already
    wanted independently: skill and input descriptions (**BUILD-27**), Human Review triage
    (**BUILD-26**), sensible resume points (`resume_from`, **EXEC-32**), and a materially better
    recovery prompt — "this step is in the login phase" is a strong prior for the agent tier. **The
    recovery-prompt reader shipped 2026-09-10** (stage e, `failure_response.js::phaseHintBlock`);
    BUILD-27/BUILD-26/EXEC-32 remain separate, unimplemented consumers of the same label. Labelling
    only, and deliberately distinct from `group_steps`: nothing downstream *acts* on a phase
    label, so it carries none of the alignment risk.

- **Which kind of model — and what is explicitly not proposed:**
  - **Prompted LLM pass — the chosen vehicle, and it already existed.**
    `llm/workflow_intent.py::build_workflow_intent_graph` was already one call per compile with a
    whole-workflow view, a compact payload (`build.py::_intent_graph_inputs` — action, target text,
    URL, heuristic hint; no DOM, no screenshots), local caching keyed on a content hash, and a
    graceful empty-on-failure path back to the rules-only route. Bindings do not exist at the point
    that call runs (it fires *before* the per-step loop), so the semantic pass is a second call sited
    after `build.py::_deduplicate_input_bindings`, reusing the same payload shape. No new prompt
    infrastructure, no new cost line, no new failure mode.
  - **Fine-tuned model — not yet, and blocked on data.** The supervised pair is (compiled package →
    human-corrected package), and that before/after diff was logged nowhere until stage (a). Capture
    it regardless of whether a fine-tune ever happens: it is the eval set for the prompt above, and
    without it there is no way to tell whether a prompt change made suggestions better or worse. This
    is the compile-time twin of the runtime recovery-data capture tracked as step 2 of **PROD-19**,
    with the same property — a month not captured is a month of training data permanently lost.
  - **Classical ML or a neural net over hand-built features — not recommended.** The features that
    matter here are exactly the semantic ones (what is this workflow *for*; is this value a constant
    or a parameter) that a feature-engineered model cannot see and a language model reads natively.
    Revisit only if the LLM pass proves too slow or too expensive per compile.

- **How the pass is fed** — two cheap changes, both shipped in (b2), both of which raise its ceiling:
  - **Sibling-workflow context.** `_intent_graph_inputs` described one workflow. Adding a compact
    summary of what the workspace's *other* workflows for the same domain named their bindings turns
    family 2 from a guess into a lookup — `customer_email` because four other workflows already call
    it that, not `email_2`. This is the compile-time twin of **BUILD-26**'s cross-workflow consistency
    check, and the compile-time version is strictly better because it fixes the name before a reviewer
    ever sees it.
  - **Routing by the compiler's own uncertainty.** `confidence/uncertainty.py` already computes
    `is_top_two_ambiguous` and `is_score_below`, so the compiler already knows which steps it was
    least sure about. Handing the model that ranked set as "look here first", rather than an
    undifferentiated step list, makes the call cheaper, faster and more precise — the difference
    between a pass that scales to a 40-step workflow and one that does not.

- **Multi-model routing per suggestion kind (open; sequenced after a precision baseline exists).**
  `workflow_semantics.py`'s call is text-only — no screenshots, no DOM — which makes this a
  cost-routing problem, not a capability problem, and the kinds do not all need the same model.
  - **Cheap tier:** `suggest_optional` and `flag_noise` are the highest-volume, lowest-risk kinds.
    They fire on ordinary shape (a stochastic step, a no-op action) and the cost of a wrong suggestion
    is a reviewer clicking reject once. Route them to the cheapest text model in the pool (Groq's
    Llama tier already in `router.py`, or a Kimi text-only call once added). This is most of the call
    volume at compile time and the one place a cheaper model directly moves the cost-per-compile
    number in `docs/cost_model.md`.
  - **Strong tier:** `rename_binding`, `parameterize_literal` and `group_steps` need the harder
    judgment — workflow-global naming, and for `group_steps` the alignment call flagged above. Keep
    these on the strongest available text model regardless of cost. A wrong `group_steps` proposal is
    the one that can desync steps↔events, which is exactly where "optimise for precision, not recall"
    must not be traded away for a cheaper model.
  - **Mechanism, not new infrastructure.** `conxa_core.llm`'s router is already keyed by task name
    (see `llm/client.py`'s task clients); this needs only a model override per suggestion kind at the
    call site in `workflow_semantics.py`, the same pattern `router.py` uses to pool Groq, Google AI
    Studio and NVIDIA NIM. Adding a provider is a router registration plus a model-name string.
  - **Sequencing.** Do this only once the eval harness has a baseline from the single-model pass.
    Splitting models before there is a precision number to compare against makes a prompt regression
    impossible to attribute.

- **Three design requirements that are cheap now and unfixable later:**
  - **Suggestions must be keyed on something stable, not `step_index`.** Inserting one step renumbers
    every step after it — the positional fragility that already produced one silent desync bug
    (**BUILD-22** / **BUILD-23**). Accept a suggestion, recompile, and a `step_index`-keyed log can no
    longer say which step it applied to. Key on the step's identity fingerprint instead (this is what
    `compiler/step_key.py` exists for). Getting this wrong does not break the pass; it quietly ruins
    the dataset the pass exists to produce.
  - **Ship the eval harness alongside the log, not after it.** The before/after log is the dataset; a
    replayable set of N recordings with known human corrections is the *scoreboard*. Without the
    second, "did that prompt change help?" has no answer and iteration becomes guesswork.
  - **Failure, cost and silence behaviour must be stated, not inferred.** This is a second LLM call
    per compile and follows `llm/workflow_intent.py`'s pattern exactly: local cache keyed on a content
    hash, graceful empty-on-failure back to the rules-only route, compile completes byte-identically
    when the provider pool is drained. Equally, **"no findings" must be a first-class and common
    outcome.** A pass that always finds something to write is worse than one that usually finds
    nothing — now literally so, since what it finds is applied rather than offered. Optimise for
    precision, not recall; `_validate_findings`'s six gates are the trust boundary and every one is
    load-bearing.

- **Explicitly out of scope — decided, so nobody adds them by analogy:**
  - **Waits and timing** (`compiler/intent_validation_rules.py`, `compiler/wait_for_shape.py`). These
    look like the same shape of problem and are not. Timing is where a policy beats a guess, and a
    model proposing wait conditions produces intermittently-failing workflows — the worst failure mode
    available, because it presents as a flaky site rather than a bad compile.
  - **Step reordering** (`compiler/dependencies.py`). Ordering is execution semantics, not meaning. A
    wrong reorder also fails in a way that looks like a site problem rather than a compiler problem,
    and the premise of this item is that the model annotates meaning and never writes the program.

- **Why required:** Human Review is the only thing standing between a compiled workflow and these six
  defects, and it is manual, unmeasured, and repeated on every single recording. It is the largest
  remaining per-workflow labour cost in the product, and it scales linearly with customers.
- **Business value:** the vendor's time-to-first-working-skill is the whole onboarding funnel. Every
  minute a person spends renaming `email_2` or deleting stray hover steps is a minute where the
  product looks like a recording tool with homework attached rather than a compiler. It is also the
  single most visible quality signal in a demo.
- **Technical value:** stops the "add another constant per widget" treadmill in four places at once,
  and — because each suggestion is a diff a human accepts or rejects — produces the labelled
  correction data that every later version of this (including a fine-tune) needs, as a side effect of
  normal use.
- **Risk / the line that moved (2026-09-09).** The original line was "the model **proposes**, the
  reviewer **disposes**" — the package byte-identical whether the call succeeded, failed, or was
  disabled. That line was deliberately moved: the model now writes, and **Human Review disposes**.
  Four things this costs, stated so nobody rediscovers them as surprises:
  1. **Two compiles of the same recording can differ.** The content-hash cache keeps repeat compiles
     of the same recording stable, but a drained provider pool produces the rules-only package, not
     the same one. Only the routes that apply *nothing* are still byte-identical.
  2. **`suggest_optional` retires "branch steps compile only from observed states + human
     confirmation."** The observed state is still required — the pass can only judge a hint the
     recorder already produced, never invent one — but the confirmation now happens after the fact.
     There is no un-confirm command in the editor.
  3. **A wrong `parameterize_literal` reaches the customer** as an input the shipped skill demands.
     Visible and fixable in Human Review, but it is real behaviour, not annotation.
  4. **`suggest_optional` can shift `structural_fingerprint`**, since it rewrites `intent` and the
     fingerprint covers the first ≤5 interactive steps' intents. Drift detection sees a different
     landmark set.

  What did **not** move: element addresses, identity bundles, assertions and the collapse machinery
  all stay fully deterministic. The *"LLM does not write selector strings on the primary compile
  path"* invariant holds literally — see CLAUDE.md, where the carve-out is now written down rather
  than left for the letter of the rule to cover.
- **Dependencies:** none blocking. Shares the LLM proxy and cost model with the existing compile
  calls. Related: **COMPILE-1** and **COMPILE-2** (two live instances of family 3), **EXEC-29a** (the
  replay-side half of family 4), **BUILD-22** / **BUILD-23** (the alignment fragility that makes
  `group_steps` is the risky output), **BUILD-26** (the review-time twin — note it still proposes an
  accept/reject diff, which is right for a conversational agent acting on a reviewer's request and
  deliberately unlike this pass), **PROD-19** step 2 (the runtime-side twin of the data capture).
- **Suggested order:** (a) log the Human Review before/after diff, keyed on step identity — *done*;
  (a2) the eval harness beside it — *done*; (b) the second LLM call into `compile_report`, dark,
  emitting `suggest_optional` first then `rename_binding` / `parameterize_literal` — *done*; (b2)
  uncertainty routing and sibling-workflow context in the payload — *done*; (c) ~~accept/reject chips
  in Human Edit~~ — *dropped; the findings are applied and Human Review is the gate*; (d)
  `suggest_assertion` and `flag_noise` — *done, `flag_noise` resolved as archive-not-delete*; (e)
  consume `label_phase` — *done, in the Tier B recovery prompt*; **(f) only now consider
  `group_steps`.** Per-kind model routing sits after (f)'s eval-harness baseline is real.
- **Complexity:** L overall, staged — (a) S, (a2) S, (b) S–M, (b2) S, (c) S as built (an applier
  plus docs; the M-sized editor UI it replaced was never written), (d) S, (e) S, (f) M–L with the
  alignment risk above. Each stage is worth doing on its own merits.
- **Success criteria:** a workflow with two same-typed fields arrives in Human Review already
  carrying distinguishing names derived from workflow context rather than `_2` suffixes; what the
  pass wrote is confined to `input_binding`, `value` placeholders, `phase`, the `try_dismiss` branch,
  an advisory text/URL/state assertion, and (archived, never deleted outright) a flagged no-op step —
  a diff against the same compile with the pass disabled shows no selector or identity-bundle
  difference; a recorder-flagged stochastic step arrives as a `try_dismiss` branch, and a hint the
  pass left alone can still be confirmed through the existing gate; every reviewer edit is logged
  with the before/after pair, keyed on a stable identity rather than a step position that renumbers;
  the eval harness reports an override rate so a prompt change can be shown to help or hurt; a compile
  with the pass disabled or the provider pool drained produces a package identical to one that never
  ran it; and the median number of manual edits per compiled workflow is measurable and demonstrably
  lower than the pre-pass baseline.

### PROOF-1 — Proof of Done, what is left: later-step proof, per-item and final checks (`partly_done`)
- **Category:** Runtime / Compiler / Build Studio
- **Description:** The design is `docs/archive/artifacts/post-action-verification.html`; the plan is the same artifact's rollout. Stages 1–4 are done (a progress tray is no longer a question; every check answers yes/no/not_yet/cant_tell; a run ends `Done.`, `Done, please check.` or `Couldn't confirm.`; an evidence notebook reads every tab and visible frame the run owns plus request/response metadata; a step that starts work carries a checklist mined from the recording, agreed to in chat, calibrated by a clean test and enforced at publish for steps that can't be undone). Long waits are now parked and re-checked (closes RT-13), and the app map learns each app's own progress/success/failure words (stage 6, runtime side done). Stage 5 (later-step, per-item and final checks) is in `Done.md`. Going to look is built for uploads (a named single file; other kinds need identity from the recording), and the healing page lists unconfirmed steps.
- **Why required:** until stage 4, an older step only has what its author had; most steps carry no proof beyond "the action ran".
- **Dependencies:** none left.
- **Also open from stage 4:** the recorder still keeps no request/response summary (`session.py::_response_recorder` only runs for auth probing), so the transport check is the generic "a data-changing request was answered" and not a recorded route template; the per-item `identity` of a result is unused.
- **Update (2026-11-14):** the proof picker is built end to end (`compiler/proof_picker.py`, `compiler/proof_gates.py`, `POST /llm/proxy/decide`, `runtime/app/result_probes.js`): a decision model scores all 10 probe types per step, code gates build `url_stays`, `row_with_identity`, `value_equals` and `later_step` checks from the recording, and the runtime answers them. **Not yet seen:** none of it has run against a real page or a real decision-model reply (unit tests only); confirm the path OpenRouter serves the model on (`SKILL_LLM_DECISIONS_PATH`, unconfirmed); tune `MIN_P` (0.6, a guess) on real recordings. Two cloud tests are unreliable and unrelated: `test_test_flow.py::test_prepare_prefills_recorded_values_and_names_what_cant_be_undone` fails on a clean checkout, and `test_llm_router_backoff.py` (timing-based) fails about three runs in four on this machine.
- **Found 2026-11-29 (while committing):** the recorded request address is not wired up. `compiler/effects.py::sent_routes` is called only by its test, so nothing sets `extras.sent_route` and no compiled check carries `probe.route`; the recorder and runtime sides are built. Wire it where `build.py` reads `requests.json`, with a compile-level test.
- **Complexity:** XL, in stages.

- [ ] **RT-CHROMIUM-1 — decide whether the runtime should auto-download Chromium when none exists.** Found 2026-09-20: `~/.conxa/chromium` did not exist on a working Execute install (Execute borrows its own browser, so it never needed it), and the `.revision`-marker self-heal in `server.js` only fires once Chromium was installed at least once. The runtime now also falls back to `%LOCALAPPDATA%\ms-playwright`, but does not download, because doing so would pull ~150 MB for every Execute-only user. Any non-Execute client (Claude Desktop) on a machine with no Chromium anywhere still gets a launch error — now surfaced honestly — rather than an install.

- [ ] **BUILD-104 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (6) chat wording was only checked with a stubbed model. A Human Edit text check that has an element still fails at run time, because the package builder drops the element.

- [ ] **BUILD-106 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (1) is built (see `Done.md`); a click that opens an unrecorded box probably waits for the click time limit before the question is asked (race the action against the box queue); Electron host panels may not raise native boxes at all (not checked); the `server.js` pause handling has no unit test (no server-level harness); after OK the step is re-checked by its own checks only, not the completion wait. (3) a "did nothing" step with no data sent now skips the name re-search and hidden popup boxes, but other Tier A stages still run: measure with the new `recovery_attempt` durations before skipping stages.

- [ ] **BUILD-107 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (1) an unlinked field error is now counted only through the browser's own `:user-invalid` and error text beside a field in a form, only for a step that may have acted; a visible unlinked error elsewhere still ends as the generic message.

- [ ] **BUILD-110 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (1) and (2) are built (see `Done.md`). Open: (7) keys and drags on a drawing area are named while recording but left out of the workflow (known limit). Also: a pasted secret box is never bound.

- [ ] **BUILD-112 — W8 parts not done (2026-11-18).** (1) Native `confirm()`/`prompt()` mid-plan are still not routed through `observeDialog` / `popupLeftBehind` (BUILD-106 (1)); needs a native-dialog answer path in the runtime. (2) A visible but unlinked field error is still not recognised (BUILD-107 (1)). (3) A "did nothing" step with a GET-only request is still re-tried by every Tier A stage (BUILD-106 (3)).

- [ ] **BUILD-113 — left open from WF-10 (2026-11-20).** (1) 10.11 "a guard is never skipped by `run_if`" half was not run live. (2) Sign-in pages are never recorded, so 10.3 (wrong password → error arm) ran on a stand-in. (3) A popup failure message does not name the popup, and "Delete all items?" was classed `decision_benign` (still never answered). (4) A required `wait_for_one_of` failure took 4.6 s for a 2 s timeout and the Studio card named the wrong step; an unrecorded covering modal took 24 s to fail. (5) A body selector `text="Close"` in an `if_present` silently did nothing and the run passed. (6) A recorded JS-confirm Cancel compiles to `dialog_dismiss`, not an `outcome_fork`; 10.8 was accepted as PASS on that reading, confirm with the owner. Detail: `docs/archive/testing-history/workflow-handoffs/WF-010.md` Observations.

- [ ] **BUILD-111 — left open from W10 (a model judges whether a step can be undone, 2026-11-18).** Built: the merged review call also returns `effects` (per step: `reversible`, `kind`, `confidence`, `reason`; `packages/conxa-core/conxa_core/llm/client.py` prompt, validated by `workflow_semantics.py::_validate_effects`, written by `second_opinion.py::apply_effect_judgements` as `signals.semantic.effect_judgement`); `action_semantics.py::judged_irreversible` makes `commit_intent_hit`, `step_has_destructive_intent` and `classify_consequence` follow it (not sure counts as cannot be undone; a stored person answer beats it). Open: (1) the prompt lives in `conxa_core`, so the cloud backend must be redeployed before Studio compiles get judgements; until then every step is unjudged. (2) Unjudged steps (older packages, a failed review call) still use the word lists (`commit_intent_substrings`, `navigation_text_tokens`, destructive tokens); the owner asked for them to go once the judgement is live, and the offline fallback then has to be "treat as cannot be undone". (5) The runtime's decision for an unrecorded popup ("looks irreversible") is unchanged; it should use the recorded step's judgement.

- [ ] **BUILD-116 — new open work found by the 2026-11-21 backlog run.** (4) A radio or checkbox that is not drawn at all (`display:none`) under a styled label is refused by the visibility gate; `set_checkbox` has the same label-covers-input problem as radios. (5) The input made from a hidden address value is not marked `sensitive` in the shipped package. (7) A name the page showed but the person never typed can still pass the step-words scrub (SG-25 residual). (8) Older packs keep a required control selector check until recompiled; an icon-only button with a test id after a consequential click leaves no element check, so build.py's "the page changed" fallback takes over, and a control appearing still satisfies it; non-English month names match exactly. (10) Studio's offline fallback and the E2E16-11 "icon-only" decision above need the owner's call on whether build.py's fallback should stop counting a change that is only a control appearing.

- [ ] **RT-21 — left open from RT-15 (DT15-5, 2026-11-21).** (1) Live re-check on WF-16 16.3 attempt 1 (a group with no sign-in apps): expect `waiting_for_host:["en.wikipedia.org"]` on the second call; the fix is unit-proven only. (2) `server.js` reads `blocker.skill` but the lock holder stores `slug`, so the "in use by another run (skill)" name never shows in the timeout message. (3) Product call, not made: a skill that still has no host (no web starting page) fails open; if the rule should be "one run of a workflow at a time, always", lock on `skill:<slug>` when the host list is empty (about 2 lines in `host_lock.js`; the session did not recommend it). (4) The WF-16 spec wording (F5) still describes the old cause.

- [ ] **RT-19 — left open from WF-14 (files at scale, 2026-11-20).** (1) In the 100/200 MB runs the upload step's file attach threw, yet the run went on to the Upload press and blamed it (proof `couldnt_confirm`, move `continue`). The attach failure itself is fixed (RT-18), but any other attach error can still take this path: suspect `cascade.js::guardDecision` returning "recovered" because a post-condition unrelated to the file box held. Reproduce once with a forced `setInputFiles` error and make a failed attach end the upload step. (3) The proof question offers the page's own count text as a check.
  (4) Found in the WF-14 retest: a 100 MB upload to a host that answers about 10 s after the bytes arrive fails closed at the Upload press ("the result it showed when it was recorded didn't appear") although the server got the whole file. The wait for the page's answer is shorter than a big transfer needs; scale it with the size of the files sent. Fails closed, never a false pass.

- [ ] **EXEC-59 — the test-browser input shield has only been checked with a fake window and an Electron spike.** Verified: CDP clicks still reach the page under an overlay view; unit tests pin when the shield is added, sized, raised and lifted. Not verified (needs a person at a real Studio): that the real mouse and keyboard are swallowed, that the hint appears on a click, that the shield never covers the pane after a run ends, and that mid-run hand-offs to a person (sign-in, a question) feel right. Also unchanged: Conxa Execute's own browser panel has no shield.

### TEST-16 — Test on real-world legacy websites (e.g. Salesforce Classic), not just modern and fixture pages
- **Category:** Testing & Cleanup
- **Description:** Every workflow tested so far runs on modern or purpose-built fixture pages. Legacy sites behave very differently: frames and framesets, table-based layouts, no stable ids or accessible names, inline `onclick` handlers, popup windows, full-page reloads on every action, odd form controls, slow server-rendered pages. Pick real legacy sites we can legitimately access (Salesforce Classic UI on a free developer org, plus other old admin/portal-style sites we have accounts on) and run the full path on each: record, compile, answer questions, replay, recover. Add the sites as new workflows in [`docs/archive/testing-history/01-WORKFLOWS-TO-TEST.md`](docs/archive/testing-history/01-WORKFLOWS-TO-TEST.md).
- **Why required:** the element description contract (recorder / compiler / runtime), iframe chain, wait and proof logic were all shaped on pages that identify elements well. Legacy pages are where those assumptions are most likely to break, and many enterprise buyers still run them.
- **Success criteria:** at least one Salesforce Classic workflow and two other legacy-site workflows recorded and replayed end to end; every failure filed as its own TODO item with repro and recovery-log evidence; passing shapes promoted into the gate suite.
- **Dependencies:** accounts / developer orgs on the target sites; LLM keys healthy (same precondition as TEST-11).
- **Complexity:** M.
- **Found via:** direct founder instruction (2026-11-18).

### Workflow Groups CI gate coverage
- **Update (2026-11-29):** group, app and `gate-signin` skill added (`716ca9d0`); `gate_replay.js` not yet run against a packed runtime.
- **Category:** Runtime / CI
- **Description:** `runtime/test/gate-skill/skill-pack/gate/pack.json` (the fixture `gate_replay.js` replays against a real host exe in CI) predates Workflow Groups and has no `groups` block, so the group-aware path in `runtime/browser.js` (`_resolveGroup`, `getGroupAuthContext`) is exercised by `runtime/test/test_group_auth.js`'s unit tests but never by the execution gate. Add a second gate fixture (or extend the existing one) with a one-app group and a matching `{company}__{appId}_raw_state.json`, and confirm `gate_replay.js` passes against it before the app-layer CI gate is considered to cover Workflow Groups.
- **Why required:** the execution gate is what actually blocks a bad app-layer release; a code path it doesn't exercise isn't really protected by CI.
- **Dependencies:** none — the underlying group-auth code already ships.
- **Complexity:** S.
- **Update (2026-08-12):** skill-pack directories now nest under `{group_id}/` on disk (`skill-packs/{company}/{group_id}/{skill_slug}/`, see `docs/TRD.md` §5.3/§5.6) — `skill_loader.js` requires this layout unconditionally, so `gate_replay.js`'s fixture-staging loop was updated to stage `gate-skill` under a `_default/` folder (matching the fallback `skill_loader.js` uses when a pack has no `skill_groups` map), keeping the gate green. That's the minimum fix to not break the gate — this item's original, broader scope (a real `groups` array + group-scoped app auth in the fixture, so `_resolveGroup`/`getGroupAuthContext` get exercised too, not just path resolution) is still open.

### CLOUD-23 — Verify a Resend sending domain for bug report emails (shipped 2026-09-24)
- **Category:** Cloud
- **Description:** The new dashboard "Report a bug" page (`docs/Backend-Schema.md` §5.9b) sends via Resend, using the default `onboarding@resend.dev` sender. That address only delivers to the Resend account owner's own inbox — fine for one internal `bug_report_to_email`, but it will silently start failing (or need a different from-address) the moment reports should reach a shared team inbox or a different domain.
- **Why required:** avoids reports quietly not arriving once the team inbox changes from the Resend account owner's address.
- **Business value:** keeps a customer-facing feedback channel actually working.
- **Technical value:** small — verify a domain in Resend, set `SKILL_BUG_REPORT_FROM_EMAIL` to an address on it.
- **Dependencies:** none.
- **Suggested order:** before `SKILL_BUG_REPORT_TO_EMAIL` is set to anything other than the Resend account's own address.
- **Complexity:** S.
- **Success criteria:** bug report emails deliver reliably to the real team inbox, not just the Resend account owner's address.

### PROD-17 — Build Studio Terms & Conditions + Privacy Policy (anti-modification, anti-resale)
- **Update (2026-11-29):** owner approved the wording 2026-11-29 (`681c8df5`). Stays open until deployed.
- **Status:** Drafting + wiring shipped 2026-08-29 — **still open pending founder/legal counsel sign-off on the drafted wording.** Founder decisions taken this session: licence unit is **per machine/device install**; the reverse-engineering ban carries a **statutory carve-out** ("except to the extent prohibited by applicable law"); licensees may **freely use, distribute, and sell the skill packages and installers they build** (subject to plan capability) but never Build Studio itself; acceptance is a **blocking first-run click-through**. Shipped: three new sections in the public Terms (`build-studio-license`, `build-studio-restrictions`, `ownership-and-outputs`) and a new Privacy section (`build-studio-local-data`) in `conxa-cloud/frontend/src/content/publicDocs.ts`; a blocking first-run gate in Build Studio (`conxa-builder/electron/renderer/src/pages/LegalGateScreen.tsx`, mounted in `App.tsx` ahead of the sign-in gate, acceptance recorded per `LEGAL_VERSION` in local storage); persistent links in the Studio Settings → About card and in the cloud dashboard sidebar. **Acceptance is now recorded server-side (same day):** the gate moved to *after* Clerk sign-in, and accepting writes an immutable, per-(user, version) evidence record to the cloud (`legal_acceptances` KV namespace — identity, workspace, document content hashes, server timestamp, client IP, Studio version, machine id) via four new Clerk-authenticated routes under `/api/v1/legal/` (`conxa-cloud/backend/app/api/legal_routes.py`, `app/services/legal.py`), with frozen document snapshots in `conxa-cloud/backend/app/legal/`. The Studio is server-authoritative and **fail-closed** — it blocks on a retry screen if the cloud is unreachable. Covered by `conxa-cloud/tests/test_legal_acceptance.py`. Not done: legal review of the wording, a dashboard screen for the acceptance export (the rows are reachable only via the admin endpoint and the Audit page), and the NSIS installer licence page (deliberately skipped — the in-app click-through is the assent record).
- **Category:** Product Strategy & Business-Risk Mitigation / Legal
- **Description:** Draft and publish Terms & Conditions and a Privacy Policy covering the Build Studio (Electron desktop app) distributed to SaaS company customers. The terms must explicitly prohibit modifying, reverse-engineering, or redistributing the Build Studio binary, and prohibit any commercial use outside the licensed relationship (e.g., white-labeling or reselling Build Studio itself, as opposed to the skill packages/installers a licensee is entitled to build and ship to their own end customers). Needs sign-off from a founder/legal counsel on the exact license grant boundaries before wording is finalized; this item is drafting + legal review + publishing (linking from the Build Studio installer/first-run screen and the cloud dashboard), not an engineering build.
- **Why required:** Build Studio is a Windows desktop binary that customers install locally — without an enforceable license agreement, there is currently no documented restriction stopping a licensee from modifying the app or using it commercially beyond the intended per-seat/per-workspace license.
- **Business value:** closes an open legal gap before wider commercial distribution; protects the company's IP in the compiler/recorder/identity-bundle logic that ships inside the Build Studio binary.
- **Technical value:** none directly — this is a legal/business document, though it may motivate future engineering work (e.g., license-key enforcement) tracked separately once the terms exist.
- **Dependencies:** `[DECISION]` — needs a founder/legal decision on license scope before drafting can finalize.
- **Suggested order:** alongside other P1 items, before any significant expansion of Build Studio's customer base.
- **Complexity:** S–M (drafting + review + adding links into the app and dashboard).
- **Success criteria:** a published Terms & Conditions and Privacy Policy exist, are linked from the Build Studio first-run/installer flow and the cloud dashboard, and explicitly bar unauthorized modification, reverse-engineering, and commercial resale of the Build Studio application itself.

### UPD-2 — `[DECISION]` Installer code-signing certificate procurement
- **Category:** Auto Updates
- **Description:** The Windows EV code-signing integration for the Build Studio installer is fully implemented in code — `installer_builder.py` runs a conditional `signtool.exe sign /sha1 ... /fd SHA256 /tr http://timestamp.digicert.com` step after the NSIS build, gated on the `CONXA_SIGN_CERT_SHA1` env var (a certificate thumbprint) and `CONXA_SIGNTOOL_PATH`. As of this audit (2026-07-04), no certificate has been procured, so builds still ship unsigned and trigger Windows SmartScreen's "Unknown Publisher" warning.
- **Why required:** per `docs/archive/MDs/Sales-Blockers.md`, this is the one remaining hard blocker for enterprise contract signature — many enterprises block unsigned executables via GPO policy, making this a fleet-deployability blocker, not a cosmetic one.
- **Business value:** directly gates the ability to close the first enterprise Windows customer.
- **Technical value:** none remaining — the engineering work is done; this is purely a procurement/ops action.
- **Dependencies:** none.
- **Suggested order:** immediate — per `docs/archive/MDs/Sales-Blockers.md`'s "Now" recommendation, this is the last thing between the current build and a fleet-deployable, GPO-safe installer. (Its listing under P4 here reflects that no *engineering* work remains, not that it's unimportant — see `docs/archive/MDs/Sales-Blockers.md` for the business-priority framing.)
- **Complexity:** S — procure a Windows EV code-signing certificate (~$200/yr), install it in the build machine's certificate store, and set the env var. No code changes needed.
- **Success criteria:** a build produced with the certificate installed passes Windows SmartScreen without an "Unknown Publisher" warning.

### EXEC-73 — Hand-over follow-ups from the WF-018 test (what was left out of the first fix)
- **Category:** Runtime / Build Studio
- **Items:** (a) *Say why it is waiting:* a hand-over resume waits behind a failed run's recovery park that still holds the site's lock (up to 180 s) and the person gets no feedback; keep the banner up with a "waiting for another workflow on this site" line. (b) *Host exe resume command:* `runtime/host/bootstrap.js` prints "Resume signal sent" without checking that anything is waiting; `arm()` should write a `<run_id>.waiting` file with its pid and the command should refuse, in plain words, when there is none or the pid is dead (ships only with a new installer). (c) *Authoring the check:* Human Edit and chat have no way to set "before going on, check that the page shows..." (`resume_when`, compiled from text on the page / address contains like `wait_until`); also `on_failure: "continue"` on a hand-over is compiled but never read by the runtime, so do not offer it until it is. (d) *Answering "Pause and let a person tick it"* does not insert the hand-over step; a second Confirm card is needed. (e) Resuming inside a loop at the row (reuse RT-9's `loopCursor`) stays under EXEC-22.
- **Why required:** found by the WF-018 test (`docs/archive/testing-history/workflow-handoffs/WF-018.md`); none blocks the main hand-over path now that it stops in plain words.
- **Complexity:** M (each item is S-M on its own).

## PILOT — P2: Verify live and polish (44 remaining)

Residue from the E2E campaigns and the "what X left open" lists: mostly checks that still need one live run, small wording and ordering fixes, and test hygiene. Run them as one batch during pilot prep.

- [ ] **BUILD-123 — what the local-first dev test fixes left open (2026-12-06).** `docs/archive/testing-history/10-LOCAL-FIRST-DEV-FIX-PLAN.md` is built (see `Done.md`). Left: say in the run result when a cookie notice was accepted or a popup was closed by the run; the live reruns (`lf-report` cookie1/cookie2/agree/closeacct/news/discard/other/bgonly/clean, `lf-frames noshadow`, `lf-dl`, `lf-row`, `lf-tabs`) and `runtime/test/e2e/integration_overlay_dismiss.js` (its third case still expects the old refusal word) have not been run on this build; the Studio and dashboard screens have not been seen running. **Complexity:** M.

- [ ] **BUILD-124 — the legal summary still describes the old resale model (2026-12-06). [DECISION]** `LegalGateScreen.tsx` (lines 28-29) tells a person they accept that "the skill packages you create with Conxa can be used, distributed, and sold to your own end customers". It is a licence statement, not interface text, so it was not reworded (OD-R2-3). Waiting on the owner: update the Terms for the whole-office model, bump the legal version, then change the summary line with it. **Complexity:** S.

- [ ] **BUILD-125 — portals with their own image captcha are not recognised as a robot check (LFB-018 limit, 2026-12-06).** Only provider frames (reCAPTCHA, hCaptcha, Turnstile) are seen, at compile (`compiler/human_check.py`) and at run (`human_check.js`). GST, Income Tax, MCA and TRACES use their own "Enter the characters shown" image captchas, so a recorded login would type the old captcha text. Needs a design: recognise a captcha box by its own label, name and image at compile, and ask for a hand-over at run. Guessing from words on a page risks false stops, so it is not a quick fix. Fits beside LF-9 or EXEC-21. **Complexity:** L.

- [ ] **BUILD-126 — one wording sweep of both apps against the PRD vocabulary (LFB-035 limit, 2026-12-06).** The main screens are fixed; old words ("skill", "skill pack", "customer") remain in less-used places: `GroupPage.tsx` (dashboard, "for customer installation"), `WorkflowDetailPage.tsx`, `FleetPage.tsx`, `DiagnosticsPanel.tsx`, `ParameterizationDrawer.tsx`, the Studio `GroupPage.tsx`, `HumanEditPage.tsx` ("Resume a skill"), `PublishPage.tsx` comments aside, and the unused `editorHelp.tsx` `toolAgentView` and `toolSelectors` ("a customer's Claude Desktop"). Check the billing meter label "Published workflows" still matches what the meter counts. **Complexity:** S.

- [ ] **BUILD-127 — round 2 of the local-first dev test: live checks not run (2026-12-06).** The round-2 fixes (`docs/archive/testing-history/11-LOCAL-FIRST-DEV-FIX-PLAN-R2.md`) are covered by unit tests and one real-browser test; not run live: `run.js lf-inf clean` and `inf2.js`, `lf-report clean|reid|late3|news|bgonly|stale|captcha`, `lf-row`, `lf-hover`, `lf-tabs`, `lf-noread clean`, a scheduled run of `lf-report clean`, and `e2e-up.ps1` then Refresh in My workflows to see the sync address is local. If the first still shows 20 items at the click, make a scroll step with no target wait for the page to settle (`settle.js::waitForSettle`). **Complexity:** S.

- [ ] **EXEC-75 — popup buttons and titles in other scripts have no signature (2026-12-06).** `runtime/app/fork.js` and `compiler/outcome_fork.py` normalise popup button labels and titles the ASCII-only way, so a non-Latin recorded popup never matches and the run stops (it fails closed). Fix both sides together with `decision_surface_cases.json` when non-Latin popups are recorded. **Complexity:** S.

- [ ] **EXEC-76 — a download link that answers 404 waits the full 120 s (2026-12-06).** `runtime/app/handlers.js` `download_observed` notices nothing until its time limit (`docs/testing/evidence/LF-DEV/R-lf-dl-404.txt`). **Complexity:** S.

- [ ] **TEST-17 — a dev lane without a video service cannot compile (gap G8, 2026-12-06).** No product change. For a dev recording, write an empty analysis into the session's video cache with a scratch script (`prepare_video` then `video.signals.write_cache(session, prepared.fingerprint, {"segments": [], "duration_s": ...})`), then press Retry. Full recipe: `docs/archive/testing-history/10-LOCAL-FIRST-DEV-FIX-PLAN.md`, "Retest blockers". **Complexity:** S.

- [ ] **BUILD-115 — left open from BUILD-85 (DT15-2, 2026-11-21).** (1) Driven headless, not in the Build Studio window. (2) A caption that comes back 1.5 s after the click is missed on both steps (simulated only): each step reads its caption again once, within 250 ms for a click and 1.5 s after typing. The real OrangeHRM page draws captions with the boxes, so no live miss; add a later read only if a real site shows it. (3) The caption fix was not followed through a compile and replay, the full `pytest -q tests` was not run, and no site was checked for relying on a nearby `<label>` naming a button or link.

- [ ] **EXEC-66 — left open from EXEC-63 (DT15-6, 2026-11-21).** (1) Not tried in the live app or with a real model call; the prompt wording for `set_loop_table` / `make_table_loop` is untested against the model, and `docs/archive/testing-history/01-WORKFLOWS-TO-TEST.md` row 11.11 should be run live. (2) The review dialog shows only the `repeat_rows` question that is already the open card; a question queued behind others shows only in chat until its turn. (3) Chat cannot supply the list's rows from the person's words (the list starts with the recording, or is entered when testing). (4) A column takes a step's whole typed value: "Hello {{name}}" becomes `{{row.col}}` and loses "Hello". (5) A loop that reads rows off the page cannot become a table from chat; deliberate, it is an address change and stays in Human Edit. (6) No renderer unit test for `ReviewQuestionsDialog`; chat step changes use the change-card path (Apply is the confirm), not `lifecycle.allowed_actions`, so adding an "edit" check at Apply would be a wider change for every chat card.

- [ ] **EXEC-64 — the recovery fixture can no longer pass R0 or R1 (left open from EXEC-62, DT15-7, 2026-11-21).** The "Buy Now" click is now a judged-irreversible step that needs a data-changing request answered 2xx plus a real confirmation; `docs/testing/fixtures/recovery-fixture.html` shows only about 11 characters of change and sends no request, so even the clean page fails the post-click proof. Make the click show a confirmation and POST to something the `:8099` server answers 2xx (the harness `CONFIRMED=1` patch in `docs/testing/evidence/EXEC-62/scripts/` shows the shape), and fix `03-ONE-WORKFLOW-RUNBOOK.md`: R0/R1 expectations (R1's "passes via `tier2_a11y`" is stale, see EXEC-31) and step 41, which checks `selector_context.alternatives`, which no longer exists.

- [ ] **EXEC-68 — left open from EXEC-10 (2026-11-26).** (1) After a run is parked on a popup question, `closeExtraTabs` makes a multi-tab resume fail as tab-not-found (raise with BUILD-117). (2) The gate-skill cookie-banner step flaked once in 6 runs. (3) Recording on demoqa is very slow (ad iframes, about one event every 2 minutes). (4) Chat proposed "check Received! and stop checking Received!" when asked for two checks at once. (5) `cascade.js` a11y recovery can settle on a `<p>` for a typing step (it matched the text "Number"); a typing step should only accept an editable element.

- [ ] **EXEC-65 — the stop message after an irreversible click says the target "could not be re-found" when it was found and clicked (left open from EXEC-62, DT15-7, 2026-11-21).** `failure_response.js::haltReasonNoteText` (the `destructiveHalt` branch) blames finding the target even when only the post-click proof failed. On a purchase that may have gone through this invites a blind re-run. Say the click was made but could not be confirmed. Wording-only change in runtime source.

- [ ] **BUILD-93 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (19) and (21) need a live Studio run (the repeat answer settling the post-build question with a real model reply; the list loop recorded → Yes → test with the 5 rows and a changed list → approve). Also open: the Studio window minimizes itself during long sessions (BUILD-94).

- [ ] **AUTH-24 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (1) none. (4) the capture misses a sign-in that asks for the name on one page and shows the password box later unless the name box is an email box or has autocomplete "username"; the scrub uses every group's names (the compile does not know its group); names under 3 characters are not kept; not covered: the page title, the video model's text in `recovery.json` `video_context`, and the build-time `_assert_no_account_text`; not tried in the live sign-in panel. (5) a failed migration or plain-fallback save is only in the backend log; a test run still writes a plain copy into the test sandbox (the runtime locks it on first read); macOS and Linux stay plain (Studio ships Windows only; upgrade path is keyring + AES-256-GCM); an older Studio build opened after the migration reads locked files as empty. Also: the test card for an expired sign-in shows the runtime's text in small print and leaves the runtime's own sign-in tab open (`test_flow.py`).

- [ ] **BUILD-94 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** Cause of the unexplained minimize not found (owner chose to leave it). Side finding: the runtime's `page.bringToFront()` (`tabs.js`, `agent_span.js`, `fresh_look.js`) makes Studio steal focus from other apps mid-test in a host panel; consider skipping it there, since the panel already chooses the shown tab.

- [ ] **BUILD-97 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (1) residue: the model's own prose naming and phase labels can still differ between compiles; the answer is pinned beside the recording and the fingerprint holds no model wording. Carrying old names over a changed input risks a stale name, so nothing more was pinned.

- [ ] **BUILD-98 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (4) the cause of an early "I'm signed in" is not proven (no log records the sign-in page address over time; the OrangeHRM e3899129 timings fit an early press); do not loosen sign-in verification without a decision; a too-early press can run up to 6 full checks (about 100 s) before "not confirmed", consider shortening. (7) the caption fix was confirmed headless on ParaBank, not through the Studio window.

- [ ] **BUILD-101 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** (2) a captured value is named after the value it read ("rs_400") when `build.py::_finish_extract_steps` falls back to `inner_text`; a label-like text ("Order total") is the intended case. Position binding (design C) is built; Human Edit does not show it (`editor/workflow_dto.py:409` needs an identifier) and a capture that already has a words binding is not offered the place question.

- [ ] **BUILD-102 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** Rest of plan W-G (sign-in expiry shown as "element not found") was not reproduced; recheck on a fresh OrangeHRM run. The pick-match card and the position question need a fresh live recording.

- [ ] **BUILD-103 — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** `choose_files` / upload on a fresh recording (request log plus file picker, then a compile) has not been seen; a press-sent upload's `fresh_look` also needs a fresh recording.

- [ ] **BUILD-114 — left open from WF-12 (workflow chat, 2026-11-20).** (1) done 2026-11-20 ("New conversation" divider and "Edit" on the last message; see `Done.md`). (2) The run warning "N/M expected landmarks are missing on the live page" is technical, and the chat repeats it ("Both landmarks it expected were missing"); reword it in `runtime/app/run.js` together with the false alarm in BUILD-90. (3) After Undo the model remembers the undone change and may refuse to offer it again ("To get it back, use Human Edit").

- [ ] **EXEC-55 — an upload still targets the hidden file input instead of answering the file picker its opening click launched.** Not the cause of the 2026-11-13 Drive failure (the upload worked), but the target is fragile on any app with a hidden input (selector confidence 0.02). Needs recorder (`session.py::_on_file_chooser` records the opener), compiler (opener link on the upload step, shown as a child of the click) and runtime (`handlers.js` upload: arm `waitForEvent("filechooser")` around the opener click). Check against TRD §9.4 ("replay must never click a file input"). Only the recorded role is fixed so far (`file` input is a button, not a textbox).

- [ ] **BUILD-84 — step 8 of the Drive workflow ("File upload" click) requires `[role="dialog"]` and takes about 11 s in every test run; the cause is not confirmed.** The recording shows Drive adds an empty, collapsed upload-tray shell (`role="dialog"`, empty title, one "Maximize" button) as soon as that item is clicked, which the recorder read as `dialog_opened` and the build turned into a required bare-role check. A bare role cannot tell which dialog opened, but demoting it was NOT done: an existing test pins that a recorded dialog is the required check, and no recovery event explains the delay. Needs a traced replay of that step.

### COMPILE-2 — `_findAnchoredField` misses react-datepicker's Date of Birth field, forcing `grid_only` instead of `typed_first`
- **Category:** Compiler Correctness
- **Description:** Discovered fixing the `mega-workflow` `date_pick` desync bug (2026-09-02, resolved — see the top of `FIX.md`). Once the steps↔events alignment bug was fixed, the Date of Birth field's compiled `date_pick` step still carries `handler_hints.date_picker.open: ""` and `strategy: "grid_only"`, even though `#dateOfBirthInput` is a real anchored `<input>` sitting immediately before it in the step list. `bridge.js::_findAnchoredField` (recorder/bridge.js:987) is supposed to resolve the calendar grid back to its owning field via `aria-owns`/`aria-controls`, falling back to `_lastFocusedEditableForDate`. react-datepicker sets neither ARIA attribute on this widget, and the fallback apparently doesn't survive the recording's intervening month/year `<select>` interactions (see COMPILE-1, same field, same session) — so `_findAnchoredField` returns `null` and the compiler falls back to the weaker `grid_only` replay strategy (drive the grid directly) instead of `typed_first` (type into the field, which is more robust against grid re-render timing).
- **Why required:** `grid_only` still works (the runtime's grid drive in `runtime/app/date_picker.js` handles it), but it's the less durable of the two strategies documented in `date_picker.py` — losing the anchored-field signal on a field that genuinely has one degrades replay robustness for no reason, on what is likely a common calendar-library pattern (react-datepicker), not a one-off.
- **Business value:** low-medium — this doesn't fail replay today; it's a quiet reliability regression on a specific (but common) date-picker library shape.
- **Technical value:** medium — `_lastFocusedEditableForDate`'s tracking lifetime through intermediate select-driven navigation is exactly the kind of DOM-focus-tracking edge case that's easy to get subtly wrong and hard to notice without a live recording.
- **Dependencies:** none blocking. Independent of COMPILE-1 (different symptom, same field/session) and of the desync fix (that fix is a prerequisite for seeing this clearly — before it, the `date_pick` step was in the wrong place entirely).
- **Suggested order:** next time `bridge.js`'s date-context detection is touched; not urgent since `grid_only` is a safe fallback.
- **Complexity:** M — needs a fresh recording of a react-datepicker (or similar) field with intervening month/year `<select>` use to confirm whether `_lastFocusedEditableForDate` is being cleared/overwritten by the select interactions, or never set for this widget shape at all.
- **Success criteria:** recompiling a react-datepicker Date of Birth field recorded via the month/year `<select>` path yields `handler_hints.date_picker.strategy: "typed_first"` with `open` naming the real anchored input.

### BUILD-13 — A cancelled file-picker click, recorded with no following upload, can still hang a run
- **Category:** Builder
- **Description:** Found 2026-08-06 while fixing the upload-workflow hang documented in `FIX.md` (compiler now drops a recorded click on a file input when it's immediately followed by the `upload_intent`/`upload` step that supersedes it — `step_anchors.py::clean_steps`). That fix is a merge: it requires the upload to actually be present in the recording to know the click was superseded. If a user opens the native file picker while recording and cancels it without choosing a file, the browser's `change` event never fires, `bridge.js` never emits `upload_intent`, and the lone `click` on the file input survives compilation untouched — including past `is_editable_target`'s file-input exclusion (also shipped 2026-08-06), which stops it being mislabeled `focus` but does not remove it. A literal `click` step on a file input still opens an undismissable native OS dialog at runtime, with nothing to drive it, hanging the run exactly as the original bug did.
- **Why required:** not urgent — it only affects a recording where the user opened and then abandoned the file picker, a deliberately incomplete recording action a user would normally redo. But it's a real, reachable hang with no current guard, in the same class of bug as the one just fixed.
- **Business value:** low-moderate — a confusing, silent hang during recording review or a customer's first run is a bad experience even if the recording that caused it was itself accidental.
- **Technical value:** two options, both deliberately out of scope for the 2026-08-06 fix (which was scoped compiler-only, no runtime change): (1) compiler-side — in `clean_steps`, drop any `click`/`focus` step on a `semantic.input_type == "file"` target that has no following `upload`/`upload_intent` anywhere later in the same recording, since such a click can never be a valid runtime step on its own; (2) runtime-side — a `page.on("filechooser", ...)` guard in `browser.js` that auto-cancels any dialog a stray click opens during a run, as defense-in-depth against this and any structurally similar case (e.g. a custom "Attach" button that wraps a hidden file input in a way the compiler can't statically detect). Option 2 is more robust (catches cases the compiler can't reason about at all) but was explicitly scoped out of the immediate fix per user direction.
- **Dependencies:** none blocking; independent of BUILD-12.
- **Suggested order:** opportunistic — pick up if this hang is ever actually hit in practice, or bundled with any other runtime `browser.js` work.
- **Complexity:** S (compiler-side drop) or S (runtime-side guard) — either alone is small; doing both is still small.
- **Success criteria:** a recording containing a cancelled file-picker click (a lone click on a file input, no following upload) either never reaches the compiled skill, or is safely absorbed at runtime without hanging.

### EXEC-27 — `probePresent`/branch-primitive polling has the same unbounded-timeout gap `pollPositive`/`pollNegative` had
- **Category:** Execution & Recovery
- **Description:** Discovered while fixing replay deadlocking on a native JS dialog (FIX.md, 2026-08-26): `runtime/app/assertions.js`'s `pollPositive`/`pollNegative` used to `await checkFn()` unconditionally and only check the deadline afterward, so a `checkFn` that never resolves (e.g. a Playwright call against a renderer blocked by an open dialog) hung the whole poll forever regardless of its `timeoutMs`. That's now fixed there (`withDeadline` races each check against the remaining deadline). `runtime/app/handlers.js`'s `probePresent` — used by the `if_present`/`try_dismiss`/`wait_for_one_of` branch primitives — does its own separate polling with the same shape and the same gap, just not yet exercised by a known-reachable hang the way `verifyStep` was.
- **Why required:** any future scenario where a branch-primitive's predicate hangs (a native dialog mid-branch-check, a hung selector query, a slow/wedged page) would deadlock the run exactly the way the dialog bug did, with no timeout protecting it.
- **Business value:** reliability — prevents a whole class of "run hangs forever with no error" failures in conditional/branch workflows specifically.
- **Technical value:** small, mechanical fix once done — likely the same `withDeadline` helper, exported from `assertions.js` and reused in `handlers.js`.
- **Dependencies:** none; the `withDeadline` helper this would reuse already exists in `assertions.js`.
- **Suggested order:** opportunistic — no known live repro yet, unlike the dialog case that forced the first fix.
- **Complexity:** S.
- **Success criteria:** `probePresent` gives up at its own timeout even when its predicate never resolves, verified by a unit test mirroring `pollPositive`'s "gives up at the deadline instead of hanging forever" test in `runtime/test/unit/test_verify.js`.

### AUTH-17 — A signed-out Google Drive lands on a marketing page that `isAuthFailure` doesn't recognise
- **Category:** Execution & Recovery / Authentication
- **Description:** Observed 2026-09-23 on the Github→Drive Run Test: with no usable Google session, `drive.google.com` redirected to `workspace.google.com/intl/en-US/products/drive/` — a public marketing page with no `/login` or `/signin` segment and no "sign in" title — so step 7 failed as "Ambiguous element resolution (no signal cleared uniqueness gate)" on the "New" button instead of as a session expiry (see `sandbox/data/runs/<id>/_evidence/evidence.json`). A dead remembered-account session lands on `/v3/signin/accountchooser` and IS recognised (AUTH-15). Pre-flight (group-level gating, AUTH-14, plus learned definitions, AUTH-13) should now stop a signed-out Google reaching the step at all; this is the mid-run backstop for an app where it doesn't.
- **Why required:** mislabels an auth failure as a selector problem and sends the person to edit a healthy workflow.
- **Complexity:** S — needs a generic signal (e.g. when the app has an `auth_definition`, evaluate the failing page against its signed-out markers/path) rather than another URL pattern.

### TEST-13 — `integration_host_lock.js` and `integration_auth_detached.js` fail on a clean checkout since AUTH-9
- **Category:** Testing
- **Description:** Both real-server e2e files (run by hand — `npm test` covers only `test/unit`) fail 4 checks each on clean HEAD (verified 2026-09-25 in a throwaway worktree). Their fixtures assume the pre-AUTH-9 detection ("an empty storage state counts as signed-in when the app lands on a non-login URL", per `integration_host_lock.js`'s own comment); the local fixture server answers every path with the same page, so the genuine signed-out baseline equals the probe and nothing ever validates. Make a pre-seeded session distinguishable from the cookie-less baseline (e.g. the server redirects `/login` → `/home` only when a session cookie is present, and the fixture seeds that cookie) or give the fixture apps a learned `auth_definition`. `integration_group_auth_error_surfacing.js` is unaffected.
- **Why required:** they guard host-lock keying and the detached sign-in flow, which are currently untested.
- **Complexity:** S–M.

### TEST-13 — Leftovers from the "Github to Drive" dev workflow investigation (2026-11-14)
- **Category:** Build Studio / Runtime
- **Description:** Open after the 2026-11-14 fixes (the file-input selector, the stale sign-in status and the "11 actions" count are fixed; see `FIX.md`). (1) **Why the Drive upload never looked finished:** the runtime logs `still_showing` and `open_requests` on `proof_park_created` (runtime log); re-run a workflow whose last step uploads and read them to confirm whether it is a real in-flight request, a page background call, or progress words left on screen, then fix only that cause (if progress words, apply the same "progress counts only on the surface that showed it" rule in `completion.js::classifySample`). (2) **Slow start:** about 90 s from Run to step 0 (runtime start ~30 s, skill load ~28 s, sign-in check 19 s). (3) **No "Check again" for a parked step:** the runtime already re-checks a parked step when `execute_skill` is called again with `resume_from` (`server.js` ~1660), but Studio's test card has no button for it and the sandbox runtime shuts down (park discarded after about 5 minutes). Add a **Check again** button on the "Couldn't confirm it finished" card and the same action in chat (`conversation/actions.py` ↔ renderer `lib/actions.ts`), and keep the park alive for the Studio session. (4) `data-key="17"` (a Drive menu command id) outranks the role + name signal by design (`compiler/named_attrs.py`); left as is. (5) Unrelated, found while testing: `tests/test_test_flow.py::test_prepare_prefills_recorded_values_and_names_what_cant_be_undone` fails on this branch without these changes (asking "test" twice makes a second card), and `tests/test_llm_router_backoff.py::test_waits_for_soonest_cooldown_then_succeeds` is timing-flaky.
- **Complexity:** S–M
- **Success criteria:** re-record the GitHub → Drive flow in dev; the log lines name the cause of (1); the others are fixed or consciously closed.

### BUILD-81 — Browser fills the pane: follow-ups (2026-11-11)
- **Category:** Build Studio / Runtime
- **Description:** The Build Studio browser now fills its pane (page 1280 px wide, height follows the pane; Claude-style two-row chrome). Left open: (1) Conxa Execute's own browser panel (`conxa-execute/app/electron/browser_panel.js`) still letterboxes (it ignores `fit`), apply the same `setActiveBounds` / `_fitBox` diff and `MIN_H`/`MAX_H`; (2) `environment.viewport.h` is the page height at session start, a pane resized later is not followed, and a parked headless session keeps the first run's height; (3) page text is drawn at DPR 1 and, on a pane narrower than 1280 px, is as small as before (true reflow was declined); (4) suspected bug: `video/prepare.py::output_rect` subtracts `scroll_position` from a bbox that is already viewport-relative, so blur and click rings land wrong when the page was scrolled; (5) `compiler/build.py::position_hint` defaults the viewport to 1280x800, not 720; (6) the finished-test footer line "Stays on the final page so you can check the result" was dropped with the footer and not re-added to the Test card; (7) check clicks and sharpness with the pane wider than 1280 px (scale above 1) on real hardware, the spike only proved 0.64 and 0.95.
- **Why required:** each is a known limit of the first version; none blocks it.
- **Complexity:** M (each item is S-M on its own).

### RT-10 — The hand-over banner is installed on the whole host browser, not just the run's pages
- **Category:** Runtime / Isolation
- **Update 2026-11-22 (WF-018):** the banner now draws only on the run's own pages (the binding answers a ping per page). The binding and init script are still context-wide; install them per page if that ever matters.
- **Description:** `runtime/app/handover.js` arms its "Done" banner with `context.exposeBinding("__conxaHandoverDone")` + `context.addInitScript(_bannerScript(...))`. When the runtime borrows a view from Conxa Execute or Build Studio's test panel (`host_browser.js`), Playwright's one context is the host app's default CDP context, which holds the app's own window and other runs' views — so the banner script and binding reach every page in the host process, including the app UI, until the runtime disconnects. Found while building BUILD-46 (`Done.md`; the recorder's embedded mode installs its bridge per run page for exactly this reason, TRD §4.7a).
- **Suggested fix:** in host-browser mode, install the binding and init script on the run's own pages (`page.exposeBinding` / `page.addInitScript`, plus pages that open later), as `recorder/session.py::_adopt_run_page_sync` does.
- **Complexity:** S–M.

### BUILD-45 — Follow-ups from the conversation redesign's last phase
- **Category:** Builder
- **Items:** (a) a test paused by an expired sign-in should *resume by itself* after the person signs in (the mockup's “Show browser / continues on its own”); today Studio keeps `wait_for_auth` false and asks for a re-test, and the group does not get its own ▲; (b) offline the composer is disabled rather than holding a message to send later (“replies will wait”); (c) the legacy Approve button in Human Edit and the old group page's record/compile/test rows still exist beside the conversation — retire them once the conversation has been used on a real workflow; (d) the sidebar's empty-workspace variant (mockup `FirstLaunch`) is the ordinary sidebar with its hint text; (e) engine-stop and offline were never exercised in a running, signed-in Studio (the shell needs a Clerk sign-in) — only through unit tests, type checks and a real-Electron check of the panel seam.
- **Complexity:** S each; (a) M.

### BUILD-44 — Small items found while mapping the conversation redesign
- **Category:** Builder
- **Items:** `get_step_screenshot` (copilot retrieval) returns a path that is pasted into the prompt but the image is never attached; one `insert_overlay_branch` accept leaves several undo entries (structural ops collapse to one); possible double bounding-box offset for relayed child-frame events (`bridge.js` plus `session.py::_finalize_payload_sync`, **unverified**); `Done.md` reuses ids BUILD-31 and BUILD-33.
  Found in Phase 5: the failure card can't show the page at the moment of failure (the evidence screenshot lives under the sandbox folder, which the `conxa-asset://` protocol doesn't serve); the compile card's "N compile credits left" assumes the `quota` event's `remaining` key (not confirmed against `/usage/compile/commit`); a confirm-only review can be edited into a free-form one afterwards without the gate re-checking the destructive step after it; the guard cannot pause inside a `for_each` body (it fails the test instead); the stop/decision of a paused test lives only in memory (a Studio restart mid-pause leaves the parked browser to time out).
- **Complexity:** S each.

### BUILD-66 — Left open by the quality pass on the understanding and review calls (2026-11-05)
- **Category:** Builder
- **Description:** The pass that made the two calls see more (video words, the understanding, input labels, page titles), retry an unreadable review reply and stop defaulting a missed verdict to "fixed" left three things undone. (1) There is no live-model quality test: `tests/fixtures/understanding_validate_cases.json` only checks the code's own checks, so no prompt or model change can be scored; needs 20-30 real recordings with known answers (values that change, questions to ask, goal) and a script that scores live replies. (2) The two calls run on whichever model the plan's pool holds (Free `glm-5.3-flash`, Starter `kimi-k3`, Pro `claude-sonnet-5`) and fall back across pools, so one recording can get different answers; pin both tasks to one strong model once the test in (1) can show it is worth the cost. (3) Neither call asks the provider for a strict JSON schema (`response_format` is `json_object`); both rely on code validators and one retry, because the Pro pool's endpoint ignores `response_format` and an OpenRouter model without support rejects the request for the whole pool.
- **Suggested fix:** (1) capture script that copies a finished Studio recording (`merged_timeline.json`, `understanding.json`, `decisions.json`) into a fixtures folder plus a hand-written expected file; scorer for verdicts, question set and goal. (2) per-task pool override in `compile_pool_for` / the proxy, off by default. (3) per-provider capability flag before sending `json_schema`.
- **Complexity:** M (1), S (2), M (3).

### BUILD-65 — Clarifying questions: what is left after phases 0-4 (2026-11-06)
- **Category:** Builder
- **Description:** Phases 0-4 of `docs/archive/research/Clarifying-Questions-Architecture-Investigation.md` shipped (see `Done.md`, BUILD-65). Everything new is behind a setting and defaults to "report" or "off", so nothing changes for a person until the numbers say so.
- **Open:** (1) Review real `clarify_events.jsonl` / `ledger_report` with `scripts/eval_clarify.py rates`, then flip `SKILL_CLARIFY_LEDGER=enforce`, `SKILL_CLARIFY_SCORING=shadow` -> `on`, `SKILL_CLARIFY_AUDIT=shadow` -> `on`; none has run on a real recording yet. (2) Replace the synthetic `tests/fixtures/clarify_gold/` cases with real recordings labelled with the slots a correct workflow needs. (3) Contradiction check: an answer ("fixed") against what the task text says varies. (4) `mark_stale` does not clear `ledger` entries when steps are re-recorded (nothing reads them yet). (5) Sandbox replay of the draft as evidence (spike; interacts with "testing waits for answers", needs a decision). (6) The renderer "Left as the compiler had it" block (`CompileClarifyCards.tsx`) type-checks but was not looked at in the running app. (7) `docs/artifacts/conxa-workflow-engine/` still shows the old two-generator picture.
- **Complexity:** M.

### BUILD-54 — What BUILD-49..53 left open
- **Category:** Builder / Runtime
- **Description:** (1) *Not verified in a live window:* re-record from a step and "record another way" (`browser_panel.adoptRun`, runtime `_handoff_park`, `host_view.adopt`) are unit-tested on each side but were never run against a real Electron window; the runtime's `tab_N` ids and the recorder's `tab_N` ids are assumed to follow the same open order. (2) *Pauses inside a loop:* only the test guard can pause inside a `for_each` body (row cursor); a hand-over there ends the run in plain words once the in-call wait runs out (no `patch_gate` check exists), and the guard still cannot pause inside a variant-branch body. (3) *Variant branches* cover "from this step to the end" only (no rejoin after the divergence) and are started from Human Edit; no chat phrase or Clarify question starts one. (4) *Failure → Clarify* asks only about a typed input whose test value differed from the recording; a failed clicked-item or page-address value does not yet produce a question. (5) *Tier B agent hand-off* (`failure_response.js`) still shows a templated clicked-item name as `{{name}}` instead of this run's text. (6) *Popup race:* the recorder now holds a popup event until its tab is registered (up to 0.5 s) but this was never reproduced in a real browser. (7) A pack's `required_capabilities` only gates runtimes new enough to read it; older app layers ignore the field.
- **Complexity:** (1) S, (2) M, (3) M, (4) M, (5) S, (6) S, (7) none (by design).

### BUILD-48 — In-app recording: follow-ups after BUILD-46
- **Category:** Builder
- **Items:** (1) a manual end-to-end pass in a running, signed-in Studio on a real site needing sign-in (sign-in in the panel, record across a site-opened tab, pause/resume, widen, Finish → compile, check `frames/`, test replay, Group page Connect) — the pieces are tested separately and in a real-Electron harness, not together in the packaged app. (2) `localStorage` of an origin whose sign-in tab already closed keeps the previous save's copy (same limit as AUTH-20). (3) Playwright's own mouse input misses on a shrunk (scale < 1) page — only human input is used while recording today, but anything that drives the record view programmatically must account for the scale. (4) A popup adopted after its first document loads gets the dialog override only from its next navigation (alerts on that first document take the CDP dialog path). (5) If the person leaves the Group page mid-Connect, the sign-in view has nowhere to be drawn until they come back. (6) A slow download hand-off blocks the recorder loop: in 1 of 3 Gate B re-runs the panel took ~6 s to hand over the file, the popup opened meanwhile was adopted late, and the first click inside it was not recorded. Claim the download off the pump thread (or keep pumping while waiting, as `_save_panel_download_sync` already does for its first 0.75 s).
- **Complexity:** S each; (1) M.

### BUILD-58 — Understanding-first pipeline: finish the removals, the Q2 round, the cards and the docs
- **Category:** Builder / Cloud / Runtime
- **Source:** `docs/archive/artifacts/understanding-first-pipeline/understanding-first-pipeline.html` (v4) and the plan it was built from; branch `feat/understanding-first-pipeline`.
- **Done (2026-10-27):** cloud video endpoint + TwelveLabs client + metering; Track A (prepare, upload client, cache, rows); Track B + merge; pre-compile understanding, ranked pre-filled Q1, decisions stored per event; `_flow_understand` replacing the auto-compile, `understand` lifecycle stage, `retry_video`; decision replay onto the compiled workflow; `video_context` on steps, in `recovery.json` and in the Tier B prompt.
- **Done since (2026-10-27):** the compile no longer cuts frames, prefetches or generates vision anchors, or sends step screenshots to the review call (`workflow_review` is a text task, prompt v5); anchors come from the recorded DOM; `video/frame_at.py` cuts one frame on demand and the region selector uses it.
- **Left:** (1) **Stored-frame code left over** (the screenshot pane, the draw-region re-target wizard, `editor/recording_visual.py` and the five visual commands were removed 2026-11-13): delete `llm/anchor_vision_llm.py` (keep `_apply_bbox_highlight`/`_bounded_jpeg_bytes` helpers or move them; the 1-click fix in `compiler/patch.py` still calls `generate_anchors_from_image_bytes`, so decide that first), `recorder/frame_extractor.py`, the `vision_anchor_*` settings and the cloud `vision_fallback_on_exhaustion` capability; (2) delete `visuals/` writing (`_write_saved_visual_assets`, `_saved_step_visual_ref`, the copies in `skill_packages_build.py` / `skill_package_builder_output.py`) while keeping `_resolveVisualRef` so older packs run; (3) take `understanding`/`intent_graph` prose out of the review call; (4) Q2 leftovers (only steps the compiler added itself) and a `test_followup` check against `AutofixCard`; (5) renderer: `understanding_summary` and `watching_video` cards, pre-selected best guess + "More questions" group on `ClarifyQuestionCard`, the `understand` stage in `StagePath`/status, dashboard toggle for `blur_all_typed_values`; (6) docs: TRD, App-Flow, Backend-Schema, cost_model, UI-UX-Brief; (7) the live 5-recording trial (matched share, Pegasus intent vs today's, blur leaks, 720p/10fps loss, recovery on text alone) and checking the bundled ffmpeg ships libx264; (8) bump and rebuild the runtime app layer for `video_context`.
- **Known gaps:** typed-text verdicts from the understanding call are not used to pre-tick the compile-time `values` question; chat said before recording is not passed to the understanding call; `phase` still comes from the second opinion (not the understanding phases); a recompile reuses `understanding.json` and decisions but not an edited description.
- **Complexity:** L.

### BUILD-59 — What the "nothing pauses by default" pass (2026-11-02) left open
- **Category:** Builder / Runtime
- **Source:** the toast-pause investigation of 2026-11-02 (a Drive "Uploading 1 item" progress panel stopped a test as "a popup needs your decision"). Done (2026-11-02): unknown surfaces are left alone and a pause needs `policy.reviewed`; one decision-surface fixture for JS and Python; a structural "picked from a list" signal (`entity_binding.py::repeating_peers`: `tr`/`li` rows, and `div` rows that name themselves, minus controls) that asks instead of defaulting to fixed; unmatched pre-compile answers reported; derived copies scrubbed on parameterize; popup stops recorded as their own test ending **and kept on the workflow** (`Workflow.last_test_outcome`, lifecycle substate `partial`); explicit `SkillStep.produces` / `consumes` slots for download→upload (`upload_binding.py`); readable titles for synthetic navigate and marker steps; the fold report says what each folded action sat next to and names it in chat; the reason the understanding call falls back is recorded (`understanding.json` `fallback_reason`, stderr).
- **Left:** (1) **Causal grouping is display-only, by decision (2026-11-02).** A click and its `download_observed` / `tab_open` / dialog marker stay separate steps everywhere they run and are edited (own failure message, own settings, smaller safer edits); the chat summary card and the Human Edit list indent the effect under its cause (`clarify.py::effect_parents`, `workflowViewerHelpers.ts::effectStepFlags`, which must stay in step). The runtime fold is rejected. Still open under this item: a hover is stored twice (the step and `handler_hints.hover_chain`, `build.py::_populate_hover_chains`). (2) **Nothing reads `produces` / `consumes` yet.** They are data; a first reader would be a refusal to delete or reorder a producing step while a consumer needs it (`patch_gate`), or the parameterize dry-run following a value across them. (3) **Titles are still not unique across a workflow**; two steps can legitimately share one. (4) **Why the understanding call fell back in session `e98e06c1`** is still unknown (no log was kept then); read `fallback_reason` the next time it happens. (5) The understanding check still sends the model no DOM; a list whose rows carry no row-like tag, role, class or id is not detected as picked-from-a-list.
- **Complexity:** M.

### BUILD-55 — Harden and slim the post-compile questions and the chat harness (audit 2026-10-26)
- **Category:** Builder / LLM
- **Source:** `docs/archive/artifacts/studio-pipeline-audit/studio-pipeline-audit.html` (published artifact), 23 findings with file:line evidence.
- **High:** (F01) general Chat's unguarded `studio_chat_actions` call (`harness.py:532`) runs before the streamed reply is appended (`:389`), so its failure erases a reply already shown; (F02) `map_free_text_to_choice` call is unguarded (`harness.py:499`); (F03) a Clarify answer's ops run one by one with no rollback and no applied-marker (`compile_flow.py:445-498`, skill saved before `clarify_store` at `:406`), so a mid-answer failure or crash can apply an answer twice; (F04) `llm_proxy_client.py` floors every request at 90 s and retries 502/503/504 twice, so `workflow_understanding`'s 30 s becomes ~230 s while Test is blocked.
- **Medium:** lifecycle gates Test on every open question though `BLOCKING_KINDS`/`blocking_open` exist unused; `clarify_store.update_question` read-modify-write is unlocked and `save` swallows errors; popup titles reworded twice (`fork_question_copy` + `clarify_question_copy`); first question waits on all wording calls; reply waits on `copilot_diagnose` whose own reply is discarded; up to 6 calls per chat message; lifecycle folds the thread file twice per derive; restart mid-check leaves a compiled skill with no questions; two "Which of these are different every time?" cards.
- **Low:** wording call skips the `copy_rewrite` cache; two keyword lists gate paid calls; unclear typed answer makes two calls; summary runs under the turn lock; chat uses the vision timeout; four LLM call styles; vision-task list triplicated; `intent_generation` prompt unused (`selector_generation`/`recovery_resolve` ARE used via `openapi_client.py`); dead code in `compile_flow.py`.
- **Plan:** see the artifact's four phases (Phase 1 ≈ 1 day of XS/S fixes).
- **Status (2026-10-26):** DONE — F01, F02 (guarded chat calls, reply saved first), F03/F06 (answers all-or-nothing, `applying` marker + interrupted-attempt guard, locked clarify store — reads, writes and `clear` now share one lock, which also fixes a Windows file-lock that could silently drop a write), F04 (interactive text tasks get a real deadline in `llm_proxy_client.py`), F05 (dead `BLOCKING_KINDS` removed; every open question blocks Test), F07/F08/F09 (post-compile calls folded into the compile's `workflow_review` call + one cached background wording call), F14, F15 (rebuild after restart via a `building` marker), F20 (partly: `fork_question_copy`/`loop_suggestion_copy` removed). STILL OPEN — Phase C: F10, F11, F12, F13, F16, F17 (chat harness call count, summary outside the lock, text timeout); Phase D: F18, F19, F21, F22, F23, F20's `intent_generation` prompt, and removing the now-unused `workflow_understanding` prompt (kept only as a test seam in `understand(call=…)`). Known gap: typed values are not judged by the merged review call (no inputs exist yet at review time), so a typed value the description names exactly stays ticked.
- **Complexity:** XS–M per item.

### BUILD-60 — Event provenance: restore UI, derived clicks, and the login-URL filter
- **Category:** Builder / Recorder
- **Source:** 2026-11-03: a recorded "Click Google Account <name>" step the person never made — Google's own script clicked its account button, and `bridge.js` recorded every click with no `isTrusted` check. Done: `origin: "script"` is stamped at capture and such events are dropped (ledgered as `not_from_user`) before any step is built.
- **Left:** (1) No Human Edit "Not from you" list with Restore — the dropped event is only in `compile_report["dropped"]` (label + sequence), not stored in full, so a wrong drop needs a re-record. (2) A click the browser itself makes (a `<label>` forwarding to its input, `detail === 0`, no preceding trusted pointer/key) is `isTrusted: true` and still recorded; needs a "last trusted input" correlation in `bridge.js` if it shows up. (3) ~~`session.py::looks_like_login_page` is a second, weaker "not part of the workflow" filter~~ — done 2026-11-04 (BUILD-61): the recording drop now uses `frame_utils.LoginFlowTracker` (strict sign-in paths; SSO hops only mid sign-in) and ledgers what it drops. (4) Confirm on a real re-recorded Google flow that the account click arrives with `isTrusted:false` (the original session's events were not available to check).
- **Complexity:** M.

### EXEC-44 — Outcome forks: follow-ups after the first release (popups that need a decision)
- **Category:** Execution & Recovery / Builder
- **Description:** The first release (2026-10-24, `docs/TRD.md` §11.4) turns a recorded decision popup ("file already exists: Replace / Keep both / Cancel") into an `outcome_fork` step with a per-state policy, asks the author about it in Clarify, can compare a second "no popup" recording with the first, pauses for a person on a risky or unrecognised popup, and refuses to auto-dismiss decision popups. Not built yet:
  1. **Native `alert`/`confirm`/`prompt` forks.** They need the dialog pre-armed before the triggering click (EXEC-29), so a native dialog still compiles to its own `dialog_accept`/`dialog_dismiss` step and is never forked.
  2. **Late popups.** A popup that opens after the fork's watch window (1.5–8 s) is only caught by the INTERCEPTED path on a later step, which now refuses to dismiss it. Keeping the fork's signature armed for the next two steps would catch it as a known state.
  3. **Insertable forks in Human Edit.** Forks only come from a recording; a vendor can't add one by hand or edit an option's steps in the UI (only `set_fork_policy`).
  4. **Learn forks from field data.** `fork_unknown` / `fork_paused` telemetry could suggest "this popup keeps appearing for customers — add it as a state" in the dashboard.
  5. **Popup screenshot on the Studio test card** (`waiting_fork`) and a second `fork_variant` offer when a workflow has several forks.
  6. **Server-level pause/resume test.** `_resumeForkStep` / the fork park in `runtime/app/server.js` is covered by `fork_pause.js` + `runForkStep` unit tests and the Studio driver tests, but not by an in-process `server.js` test (none exists for `_resumeReviewStep` either).
  7. **Real-app check.** Re-record a Google Drive upload with an existing file and run it through Claude Desktop with the file present and absent (the manual verification in the plan).
- **Why required:** the first release deliberately keeps the safe default (fail closed to a person) everywhere it is incomplete, which costs interruptions rather than correctness.
- **Dependencies:** item 1 depends on EXEC-29's dialog pre-arm; item 4 on the tracking/drift dashboards.
- **Complexity:** M overall; each item is independent.
- **Success criteria:** a workflow recorded against a popup that sometimes appears runs unattended on the paths the author approved, and every other path ends with a person's decision — never a silent Replace, Delete or Cancel.

### BUILD-19 (original) — `build-app-local.ps1` still reads app-layer files from the pre-split flat `runtime/` layout, so it fails on every file
- **Category:** Builder / Runtime (dev tooling)
- **Description:** Found while removing the dead `bootstrap.js` copy from the app-layer build lists (2026-08-22). Commit `8de4394` moved the app-layer modules into `runtime/app/` and the exe-only ones into `runtime/host/`, and updated `.github/workflows/build-runtime-app.yml` (`app/$f`, `host/bootstrap.js`) — but `scripts/build-app-local.ps1` still resolves every source as `$RuntimeDir\$f` (e.g. `runtime\server.js`), where none of those files exist anymore (the runtime root only holds `check_host_manifest.js`/`check_pkg_stubs.js`). Every obfuscator invocation in the script fails with ENOENT, so the local app-layer build has been broken since the split.
- **Why required:** the script is the documented way to test local app-layer edits through the real host exe path ("Run this after editing server.js, run.js, resolver.js…" — README's local-build table points to it); right now any local app change can only be tested by pushing an `app-v*` tag through CI.
- **Business value:** restores the fast local dev loop for runtime work; without it every runtime iteration costs a CI round-trip.
- **Technical value:** mechanical fix — mirror the workflow's mapping: `$src = "app/$f"` for all entries (bootstrap.js was removed from the list in 2026-08-22), plus re-syncing the file list against the workflow's current one (the script is also missing newer seam files such as `host_bridge.js`, `cli_installer.js`, `recovery_park.js`, `failure_response.js`, `tool_defs.js`, `run_config.js`, `recovery_log.js`, `interpolate.js` if those were added after its list froze).
- **Dependencies:** none.
- **Suggested order:** next time anyone needs a local app-layer build — until then CI remains the only working builder.
- **Complexity:** S.
- **Success criteria:** running `.\scripts\build-app-local.ps1` after editing e.g. `runtime/app/run.js` completes, stages the result under `<studio-home>\deps\conxa-app\<version>\`, and Test Skill replays it successfully.

## LAUNCH — P1: Required before public launch (9 remaining)

Billing and limits, update signing and hosting, security hardening, onboarding and support. A paying, unsupervised customer needs these.

### CLOUD-30 — Switch Studio workspace sync on
- **Category:** Cloud / Build Studio
- **Description:** Sync is built and off. Before `SKILL_STUDIO_SYNC_ENABLED=true`: review and publish `backend/app/legal/privacy-draft-2026-11-28.md` (steps at its end), update the home page privacy answer, move the database off Render's free plan.
- **Complexity:** S (mostly a decision) `[DECISION]`
- **Success criteria:** every Builder accepted the new policy and two computers share a workflow on the live service.

### CLOUD-31 — Live verification of people, billing and sign-in
- **Category:** Cloud
- **Description:** Not yet tried against real services: Clerk organization and application invitations (email+password on, member limits), session revocation, Cashfree yearly plans and cancel-on-upgrade in sandbox, the device-code sign-in with a real installer (needs a new host build for sign-in during install), a customer S3 bucket.
- **Complexity:** M
- **Success criteria:** the verification list in the plan runs end to end on the live service.

### CLOUD-32 — Measure real model cost and compile quality
- **Category:** Cloud
- **Description:** Margins rest on an unmeasured reasoning factor (`docs/cost_model.md` §5.3). Compile no longer sets reasoning effort or a provider order (removed 2026-11-30); check compile quality, the provider split and cost per compile from `compile_usage`. Business and Enterprise lose money in a worst month at the raised allowances.
- **Complexity:** S
- **Success criteria:** the cost model's tables are replaced with measured figures.

### UPD-1 — True skill-pack cryptographic signing
- **Category:** Auto Updates
- **Description:** Today, only the runtime/app *update manifest* is Ed25519-signed (`manifest_signer.py`, verified by `runtime/manifest_manager.js`). Individual skill packs still rely on the bearer `sync_token` model (per-company, minted at publish time, embedded in `pack.json`) rather than a publisher signature over a per-pack Merkle manifest, as originally specced in the research corpus's `04-architecture/07-skill-pack.md` Part 2.
- **Why required:** the sync token is a read-only, single-company-scoped bearer secret — reasonable as a low-severity accepted tradeoff (see `docs/Security.md` SG-08, `docs/TRD.md` §17), but it's not a cryptographic signature, meaning skill-pack authenticity/integrity relies on transport auth rather than a verifiable publisher signature the way the update manifest now does.
- **Business value:** strengthens the supply-chain story for the distributable skill-pack artifact, which the research corpus identifies as a real differentiator (a signed, versioned, licensable artifact competitors built around live agents don't have an equivalent to).
- **Technical value:** brings skill-pack integrity guarantees up to the same standard already established for the runtime/app update manifest, closing an inconsistency between the two.
- **Dependencies:** benefits from BUILD-1 (Compiler IR) for a natural per-pack content hash to sign over, though it isn't strictly blocked by it.
- **Suggested order:** can proceed independently of BUILD-1, but is more natural once a CIR-based content hash exists.
- **Complexity:** L — signing key management, a per-pack Merkle manifest format, and updating both the publish flow and the runtime's verification path.
- **Success criteria:** a published skill pack carries a publisher signature the runtime verifies before installing, independent of (in addition to) the existing bearer sync-token auth.

### UPD-3 — Authenticode-sign the runtime self-update binary
- **Category:** Auto Updates
- **Description:** Distinct from UPD-2 (which covers the Build Studio installer `.exe`), the runtime's self-update binary (`conxa-runtime.exe`, downloaded via the signed manifest) is itself still not Authenticode-signed — only its SHA-256 (sourced from the now-signed manifest) is verified. Per `docs/Security.md` SG-09, if the manifest-signing key were ever compromised, an attacker could still ship an arbitrary signed manifest entry pointing at a malicious binary, since there's no second, independent trust check on the binary itself.
- **Why required:** the manifest-signing half of this gap was already fixed (2026-07-01, Enterprise-Grade Auto-Update Architecture) — this is explicitly the "still open" half of a partially-fixed High-severity security gap, not a new finding.
- **Business value:** closes a real (if currently unexploited) supply-chain risk on the auto-update path that customers' security teams may ask about during enterprise due diligence.
- **Technical value:** adds a second, independent trust check beyond the manifest's own signature, so a compromised manifest-signing key alone is insufficient to install a malicious binary.
- **Dependencies:** none; independent of UPD-1/UPD-2 (different binary, different signing mechanism).
- **Suggested order:** can proceed in parallel with UPD-1; lower urgency than UPD-2 since it requires a compromised signing key to actually be exploitable.
- **Complexity:** M — add a `signtool` step for `conxa-runtime.exe` in `build-runtime-host.yml` (parallel to the Studio installer's signing step) and a verification check in `manifest_manager.js` before `--selfcheck`/activation.
- **Success criteria:** `conxa-runtime.exe` is Authenticode-signed as part of the build; `manifest_manager.js` verifies this signature independently of the manifest's own Ed25519 signature before activating a downloaded binary.

### UPD-4 — Move release-artifact hosting off GitHub Releases before the source repo goes private
- **Category:** Auto Updates
- **Description:** Per `research-analysis/ops/private-repo-migration.md`: the source repo can be made private, but release-artifact downloads (host exe, `keytar.node`, app-layer zip, Build Studio installer) currently default to public GitHub Release URLs consumed by unauthenticated customer clients — `bootstrap.py`'s deps-manifest fetch, the runtime's Ed25519-signed `manifest.json` self-updater, and the Cloud frontend's Studio-installer/electron-updater feed all resolve to `github.com/.../releases/download/...` URLs built from `CONXA_GITHUB_REPO`. Making the repo private without changing this breaks every one of those unauthenticated download paths. `build-runtime-host.yml`/`build-runtime-app.yml` construct the same GitHub Release URL inline in their manifest-publish steps, not from a shared env default, so they're the pieces most likely to be missed. (`promote-release.yml`, previously the trickiest spot, was removed 2026-09-17 — see UPD-5.)
- **Why required:** this is a real, actionable, already-fully-scoped migration plan sitting unimplemented in the research corpus — not a hypothetical concern. If the repo visibility is ever changed without this work landing first, every currently-installed runtime's self-update and every fresh Build Studio bootstrap breaks simultaneously.
- **Business value:** removes a blocker to making the source repo private (a reasonable IP-protection step for a company with paying customers) without breaking any existing customer installation's ability to update.
- **Technical value:** the source doc already specifies the target shape precisely: CI keeps building the same artifacts, but uploads them to Conxa-owned public artifact storage in addition to (or instead of) a GitHub Release, and `updates_routes.py`'s `_release_url()` plus the two build workflows' inline URL construction both point at the new base instead of GitHub. Signing/verification logic is unaffected — only the URL host changes.
- **Dependencies:** none blocking; can proceed independently of the actual repo-visibility change (do this first, then flip visibility once validated). Loosely related to CLOUD-2's blob/CDN storage work — both are "stop relying on ad-hoc storage for distributed artifacts" efforts and could share infrastructure decisions.
- **Suggested order:** before any decision to make the repo private, not after — do this whenever that decision is made, not urgently otherwise.
- **Complexity:** M — the source doc's own validation checklist (logged-out downloads of every manifest-referenced URL) is the acceptance test; the actual code change is concentrated in `updates_routes.py` and the two build workflow files.
- **Success criteria:** every item in `research-analysis/ops/private-repo-migration.md`'s own validation checklist passes from a logged-out machine, including a fresh tagged release that posts a stable manifest pointing at Conxa-owned artifact URLs, not GitHub Release URLs.

### PROD-12 — Customer onboarding & support: guided walkthrough, troubleshooting runbook, "request a fix" path
- **Category:** Product Strategy & Business-Risk Mitigation
- **Description:** A guided "connect your app" walkthrough for the auth/record-session step, a troubleshooting runbook a non-technical user can act on when a run fails (today they just get a raw recovery payload and a `resume_from` token), and an explicit "request a fix" escalation path to the vendor/Conxa team.
- **Why required:** identified in the go-to-market readiness research as the one non-self-serve step in an otherwise-strong onboarding flow (install, connect, record, and compile all work well; troubleshooting a failure is "the hole"). For an initial small cohort of customers this is acceptable as a deliberately-staffed white-glove model, but it should be a planned staffing decision, not a surprise support load.
- **Business value:** reduces support burden per customer and improves the credibility of the "self-serve" pitch as the customer base grows beyond a hand-held first cohort.
- **Technical value:** builds on the already-shipped error-code UX mapping (Implementation-Plan §2.8) — this item is the next layer up (a runbook and an escalation path), not a duplicate of that work.
- **Dependencies:** benefits from PROD-11's health dashboard and drift alerts, which feed directly into what a troubleshooting runbook would need to explain.
- **Suggested order:** moderate priority — relevant as soon as the customer base grows past a small, founder-supported cohort.
- **Complexity:** M.
- **Success criteria:** a non-technical user who hits a failed run can follow a runbook to a resolution, or has a clear "request a fix" path, without needing to interpret a raw recovery payload themselves.

### PROD-3-UI — Studio UI for entity-binding confirmation, Strict Mode, and the safety score
- **Category:** Product Strategy & Business-Risk Mitigation / Builder
- **Description:** The safety-core mechanisms shipped 2026-08-29 have no dedicated editor UI yet: confirming a detected entity binding, or setting a workflow's Strict Mode ceiling, both work only through the generic step-patch mechanism / a `CONXA_STRICT_MODE_MAX_TIER` build-time env var — not a purpose-built control. Also open: publishing a measured per-skill safety score ("0 wrong actions in 12,400 runs") and before/after screenshots on every consequential step (Answer 12's evidence layer). **Update (2026-09-12, PROD-3-DRYRUN):** same gap now also applies to `SkillMeta.compensation_skill` — the backend/runtime half (linking + offering it after a failure) is done, but linking one is patch-only, no editor control. **Update (2026-09-12, EXEC-38):** and to `for_each` loop bodies — tracked separately as `EXEC-38-UI` since it's a distinct, larger control (a `BranchBodyEditor.tsx` variant) rather than a form field, but the same underlying gap.
- **Why required:** the backend/runtime guarantee already exists and is tested; without an editor surface a vendor cannot practically use it at scale (confirming bindings one JSON patch at a time), and without a published score the safety claim stays a marketing line rather than "measured and published."
- **Business value:** makes the safety mechanism actually usable day-to-day, and the published score is described as a sales weapon in its own right ("measured safety is a sales weapon; claimed safety is just marketing").
- **Technical value:** the data already exists on `StepEditorDTO.entity_binding` and per-skill telemetry (`rec_halt`, the new `entity_binding_not_found` recovery-log event) — this is UI + aggregation, not new core logic. `conxa-cloud/backend/app/services/tracking_analytics.py`'s `health_score` (line ~294) is the natural home for the score, alongside its existing weighted-factor pattern.
- **Dependencies:** PROD-3 safety core (done).
- **Suggested order:** alongside or shortly after PROD-3-DRYRUN — this is what makes the shipped mechanism sellable rather than just correct.
- **Complexity:** M — an Entity Binding confirmation card in `StepConfigForm.tsx`, a Strict Mode selector in `PublishPage.tsx`, a safety-score aggregation + dashboard card, and screenshot capture on consequential steps (the runtime already has JPEG pre-step capture machinery — `maybeCapturePreStep` — to extend).
- **Success criteria:** a vendor can confirm an entity binding and set Strict Mode from the Human Edit / Publish pages without hand-crafting a patch; a per-skill safety score is computed and shown on the dashboard; before/after screenshots are captured and viewable for a consequential step's run.

---

### TEST-3 — Residual low-severity security hardening (SG-08, SG-12, SG-13)
- **Category:** Testing & Cleanup
- **Description:** Three low-severity, currently-accepted gaps remain open in `docs/Security.md`: SG-08 (sync token is a shared installer-scoped secret, not rotatable per-installer — see also PROD-10's per-device-identity replacement plan), SG-12 (company name used in file paths without re-validation in `auth_manager.js`/`sync.js`), and SG-13 (no per-user identity at runtime — `uid` is spoofable, only per-company auth exists). All three are already documented as accepted low-severity tradeoffs, not urgent fixes.
- **Why required:** listed for completeness so they don't fall off the radar entirely — each is individually low-impact, but worth a look if runtime auth is ever revisited for other reasons (e.g., alongside CLOUD-1's RBAC work, since "no per-user identity at runtime" (SG-13) is conceptually related to enterprise RBAC granularity).
- **Business value:** low — these are defense-in-depth items, not known-exploitable gaps.
- **Technical value:** closes out the security-gap tracker's remaining open items, keeping `docs/Security.md` accurately reflecting "everything genuinely resolved vs. still open" rather than a slow accumulation of low-priority items.
- **Dependencies:** SG-13 (per-user runtime identity) is naturally related to CLOUD-1's RBAC work — consider bundling if CLOUD-1 is ever scoped in detail. SG-08 is directly superseded if PROD-10's per-device identity work ships.
- **Suggested order:** opportunistic; bundle with CLOUD-1 or PROD-10 if convenient.
- **Complexity:** S each.
- **Success criteria:** each gap either gets a real fix (e.g., path re-validation for SG-12) or an explicit, documented "accepted risk, will not fix" decision in `docs/Security.md` rather than sitting in an ambiguous "Low, not urgent" state indefinitely.

## LAUNCH — P2: Should have for launch (46 remaining)

Scale, hygiene, test coverage, documentation and the second wave of reliability work. Launch can slip a few of these, not all.

### CLOUD-2 — Materialize dashboard aggregates instead of re-scanning every run per request
- **Category:** Cloud / Performance
- **Description:** `app.services.tracking._visible_run_records` loads **every** run's full event list out of KV on every dashboard request, and every aggregate is derived from that list in-process. The 2026-08-07 operations-dashboard redesign was built to pay this cost exactly once per request (`tracking_analytics.dashboard` performs the single scan and threads the records into `_dashboard_metrics` via its `records` parameter), so it did not regress today's latency — but the cost is O(all telemetry ever ingested) and grows without bound. The fix is a daily rollup written at ingest time (or on a schedule) that the dashboard reads instead, falling back to the live scan for the current partial day.
- **Why required:** the redesign puts far more on the dashboard than the old page did, and the whole surface is now the post-login landing page, so this scan runs on every session. At a few thousand runs it is fine; at a few hundred thousand it becomes the slowest thing in the product, on the screen customers see first.
- **Explicitly not the fix:** a short-TTL in-process memo over `(workspace_id, range)`. It was considered and rejected — the dashboard's Refresh control invalidates the query and refetches, so a TTL cache would hand back byte-identical data and make an explicit user action silently do nothing. Any cache here has to be invalidated by ingest, not by a timer, or bypassed on explicit refresh.
- **Business value:** keeps the first screen after login fast as customer run volume grows, which is precisely when the dashboard matters most.
- **Technical value:** removes the only unbounded-cost read path in the cloud; also makes longer ranges (90d, and eventually year-over-year) viable, which the current scan makes progressively more expensive.
- **Dependencies:** none. Benefits from EXEC-9's richer events landing first so the rollup schema is designed once.
- **Suggested order:** before the first customer with sustained daily run volume; not urgent at pilot scale.
- **Complexity:** M — rollup table/namespace, write path at ingest, read path with partial-day fallback, and a backfill for existing telemetry.
- **Success criteria:** dashboard response time is flat with respect to total ingested runs; the live scan is used only for the current day's partial bucket; Refresh still returns genuinely fresh data.

---

### CLOUD-4 — Write-side telemetry retention pruning
- **Category:** Cloud / Storage
- **Description:** Analytics retention (`analytics_retention_days` per plan) is enforced read-side only (`app/services/tracking.py`, filtering `_visible_run_records`/`_visible_runtime_registrations`) — see `docs/Security.md` SG-16. Raw telemetry past a workspace's retention window still exists in `tracking/{company}` KV; nothing deletes it. Add an amortised prune (on ingest, or a periodic sweep) that deletes rows past the longest contractually-possible retention window.
- **Why required:** read-side filtering is correctness-complete for the customer-facing "you can't see data older than N days" promise, but not a real deletion guarantee, and storage grows unbounded.
- **Dependencies:** ~~the prune needs the *publishing workspace's* plan, and there's no cheap workspace-id-keyed billing read today (`billing_for()` takes a `Principal`, not a bare workspace_id) — solve that lookup first, or accept a periodic batch job that resolves it per company.~~ Unblocked 2026-08-09: `app/services/saas.py::billing_for_workspace(workspace_id)` now exists (added for the delta-sync distribution gate, see resolved CLOUD-3) — reuse it here instead of adding a second lookup.
- **Complexity:** M.

### AUTH-12 — Built-in app catalog with one-click "Connect" (known-good sign-in config for popular apps)
- **Category:** Execution & Recovery / Authentication (spans Build Studio, Cloud, Runtime)
- **Description:** Ship a Conxa-maintained catalog of popular SaaS apps (GitHub, Google, Render, Vercel, Slack, Notion, HubSpot, Stripe, …). Each entry carries verified sign-in facts: display name + logo, `login_url`, an optional `success_url` hint, sign-in-provider quirks (e.g. "redirects `www.` → bare host", "SSO via accounts.google.com"), and — the important part — an **authenticated marker** that is known to be true only when signed in (a URL pattern, a selector, or an account-menu probe like AUTH-8's `accountNameProbe`). The customer sees "Connect GitHub" once, signs in once, and is done; the company no longer hand-types `login_url`/`success_url` per app in the Group Auth Wizard, and the runtime no longer has to *guess* whether sign-in finished for catalog apps.
- **Why this is browser-based, not OAuth:** Conxa skills replay clicks in a real Chromium, so they need a signed-in *browser session* (cookies/localStorage), not an API token. An OAuth "Connect" like Claude's connectors would give a token the browser can't use. True API connectors are a different execution engine (see "Out of scope" below).
- **Why required:** sign-in is the most fragile step in the customer flow. The generic detection ladder (`login_signals.js`, `browser.js::_signedOutBaseline`, AUTH-5/6/7/8/9) exists because each app's sign-in shape was unknown; GitHub's `www.` redirect broke it twice. For known apps we can replace guesswork with facts, and for unknown apps the generic ladder stays as the fallback. It also removes the per-app setup a company does before recording.
- **Proposed design (to confirm before building):**
  1. **Catalog data + schema.** New `CatalogApp` model in `packages/conxa-core/conxa_core/models/` (`slug`, `name`, `logo`, `login_url`, `success_url?`, `signed_in_check`, `notes`, `catalog_version`). Stored as a versioned JSON file owned by Conxa (start bundled in the repo; later served from Cloud so entries can be fixed without shipping a new Studio/runtime).
  2. **Cloud endpoint.** `GET /api/v1/catalog/apps` (list, ETag/version) under the existing `/api/v1` prefix; documented in `docs/Backend-Schema.md` and `docs/TRD.md`. Read-only, no per-tenant data.
  3. **Build Studio.** In the Group Auth Wizard, "Add app" offers the catalog first ("Pick from popular apps"), with "Custom app" as the existing manual path. Picking an entry pre-fills `GroupApp` (name, `login_url`, `success_url`) and stores a `catalog_slug` on it. Update `docs/UI-UX-Brief.md`.
  4. **Pack contract.** `pack.json.groups[].apps[]` gains optional `catalog_slug` + a frozen copy of the entry's `signed_in_check`, so the runtime works offline and is not affected by a later catalog edit until the next publish.
  5. **Runtime.** In `login_signals.js` / `browser.js`, when an app has a `signed_in_check`, use it as the primary "signed in?" answer for pre-flight validation, the prover, and login-completion. No `signed_in_check` (custom app) → the current baseline-compare ladder, unchanged. The catalog check must never *replace* the prover — it is one more signal, and the human "I'm done" (AUTH-6) still overrides.
  6. **Customer-side "Connect" UX.** A single "Connect apps" panel in the runtime/Execute showing each required app as a card with Connect / Connected ✓ / Reconnect, opening one sign-in tab per tap (reuses the existing per-app sign-in-tab machinery, `authenticate` tool, and Execute's per-tab Done button). No new auth primitive.
  7. **Catalog maintenance.** A small CI check that loads each entry's `login_url` in a signed-out context and asserts it still looks like a login page and the `signed_in_check` is false (a cheap "catalog CI"), so a site redesign is caught by us, not by a customer. Start with 5–8 apps and grow from real demand.
- **Invariants to respect:** auth files/storageState still never enter build output; sessions stay local and encrypted (AES-256-GCM, per-app keys); the catalog holds only public, non-secret facts; no LLM in the sign-in decision path; all routes under `/api/v1`; cloud still does not execute or record.
- **Open questions:** (a) is the catalog bundled or Cloud-served in v1? (recommend bundled first, Cloud-served once it changes more than monthly); (b) what shape is `signed_in_check` — URL pattern only, or also selector/probe? (recommend "URL pattern or account-probe", never a bare host match, given AUTH-9's lessons); (c) does a catalog entry ever replace a company's own `login_url` override? (recommend: company override wins, catalog is a default).
- **Out of scope (separate items if wanted):** (1) True OAuth/API connectors that call an app's official API instead of replaying browser steps — a second execution engine with its own recovery/telemetry/billing model, would need its own `[DECISION]` item and design. (2) Importing the customer's existing Chrome/Edge sessions — Windows encrypts those cookies (app-bound encryption) and it raises privacy concerns; at most a time-boxed feasibility spike, not a build item.
- **Dependencies:** builds on AUTH-1…AUTH-9 (all in `Done.md`); relates to AUTH-10 (a catalog `signed_in_check` is the natural fix for its "public success page" edge case for catalog apps) and the `login-desk.html` design artifact (AUTH-11, done — in `Done.md`; re-check it if this lands); no blocker.
- **Suggested order:** first slice = schema + 5 hand-verified apps + Studio picker + runtime use of `signed_in_check`, bundled (no Cloud endpoint yet). Then Cloud-served catalog + catalog CI, then the customer "Connect apps" panel polish.
- **Complexity:** L overall (S for schema + picker, M for runtime `signed_in_check`, M for Cloud endpoint + catalog CI, M for the customer Connect panel).
- **Success criteria:** a company adds GitHub to a group by picking it from the catalog (no URLs typed); a customer connects it with one tap and one sign-in; a valid GitHub session passes pre-flight without a false "expired"; a catalog app whose sign-in page changes is caught by catalog CI before a customer hits it; custom (non-catalog) apps behave exactly as today.

### PROD-11 — Skill health dashboard + fast re-record + "skill CI"
- **Category:** Product Strategy & Business-Risk Mitigation
- **Description:** A live per-skill health score with drift alerts and a fast diff-based re-record/republish flow (target: under 15 vendor-minutes per republish), plus "skill CI" — since the vendor owns the target app, let them add a `conxa test` step to their own release pipeline that dry-runs all published skills against their staging environment on every deploy, so a redesign that would break a skill fails the *vendor's* build before it ever reaches customers.
- **Why required:** answers "teach once, run forever quietly becomes re-record after every redesign" — the maintenance cost that "less hassle than a connector" depends on actually being small. Skill CI specifically is described as something no traditional automation vendor can offer, since their customers don't own the target app and Conxa's do — it's called out as possibly Conxa's single most differentiated feature, "falling out of the vendor-automates-their-own-product model almost for free."
- **Business value:** makes the "maintenance is genuinely small" claim provably true rather than asserted, which is central to the whole "cheaper than building/maintaining a connector" pitch; skill CI in particular could make most redesign-breaks invisible to customers entirely.
- **Technical value:** the health-dashboard half overlaps with the already-shipped drift-detection queue (`GET /api/v1/tracking/{company}/drift`, Implementation-Plan §2.2) and with EXEC-2's fleet-flywheel work — this item is the vendor-facing UX and CI-integration layer on top of that existing detection mechanism, not a duplicate of it. Also overlaps `docs/UI-UX-Brief.md`'s existing "fast re-record" UI backlog item.
- **Dependencies:** builds on the existing drift-detection queue; benefits from EXEC-2's automation work for the "fast re-record" half to eventually become semi-automatic.
- **Suggested order:** high value — sequence alongside EXEC-2, since both work from the same underlying drift-detection signal.
- **Complexity:** L — the dashboard/re-record UX is moderate; the "skill CI" integration (a CLI tool the vendor's own CI calls) is a new, self-contained deliverable.
- **Success criteria:** a vendor can see per-skill health and drift status in the dashboard; a `conxa test` CLI step exists that a vendor can wire into their own build pipeline and that fails the build when a staging-environment change would break a published skill.
- **Partial progress (2026-08-07):** the *health-dashboard half* of the first success criterion is done — the operations-dashboard redesign ships per-skill rollups with success rate, period-over-period delta, p50/p95 duration and a per-version breakdown (`/dashboard/workflows`), a step-level drill-down, and drift status on `/dashboard/healing`. Still open: the fast diff-based re-record/republish flow and the `conxa test` skill-CI integration, which are the differentiated parts of this item.

### PROD-1 — Per-tenant reliability: first-run calibration + persistent repair memory
- **Category:** Product Strategy & Business-Risk Mitigation
- **Description:** Two combined mechanisms for the "a skill recorded on one account may not work on another customer's account" risk. (1) **First-run calibration:** before a skill's first real run on a new customer's account, quietly walk through it in a safe, no-changes way — confirm each target actually exists, learn local-language labels, take fresh screenshots, and flag likely plan/permission differences *before* the customer hits a failure. (2) **Persistent repair memory:** after a validated repair, remember it in a local, per-account adjustment layer (the signed pack itself is never modified) instead of re-paying the same LLM repair cost on every subsequent run.
- **Why required:** a skill compiled against the vendor's own demo account routinely meets different labels, permissions, and available screens at each customer — described as "genuinely works but needs the real-world proof" in the source doc, and flagged there as the #1 priority test in the whole business-risk review.
- **Business value:** first-run success rate is described in the source doc as "the number the thesis lives on" — this is what makes that number controllable rather than a roll of the dice per customer.
- **Technical value:** the repair-memory half directly attacks recovery cost: the source doc estimates a workflow with 2 weak steps drops from ~7,200 tokens *every run* to ~1,200 after the first repair, meaningfully increasing how many runs fit in a customer's Claude usage session.
- **Dependencies:** benefits from EXEC-1 (conditional steps, for handling permission-gated UI differences) and the resolver/scoring machinery already shipped (`resolver.js`, `selector_score.py`), which the source doc notes "already exists" for most of this.
- **Suggested order:** high priority — the source doc calls the real-world cross-account test "the #1 priority in the main report."
- **Complexity:** M — mostly wiring existing scoring/resolution machinery into a new pre-flight pass and a small local overlay store, not new core algorithms.
- **Success criteria:** a skill's first run on a new customer's account either succeeds cleanly or surfaces a specific, actionable pre-flight warning (not a mid-run failure); by the Nth run on that account, repair costs measurably drop toward zero.

### EXEC-21 — Human review points: record where a person is genuinely needed, and pause there
- **Status (2026-09-15):** the **hand-over** shape shipped — a first-class `handover` step type
  (`runtime/app/handover.js`, `run.js`'s pre-dispatch interception, `server.js`'s park/resume,
  authoring via `action_registry.py`/`patch_gate.py`/`skill_package_builder_saved_skill.py`, see
  `docs/TRD.md` §11.4 and `docs/Backend-Schema.md` §3.4k for the full mechanism). Reused EXEC-13's
  park-and-resume primitive as specified, with the two differences this entry called out in
  advance: the host lock is released (not held) for the pause — `PARK_TTL_MS` stayed the wrong
  lifetime for a person, so hand-over gets its own person-scale `HANDOVER_PARK_TTL_MS` (30 min
  default) instead — and the resume is now driven by three signal sources with no EXEC-13
  equivalent (an in-page banner via `context.exposeBinding`, a file drop mirroring the scheduler
  daemon's own command pattern plus a `conxa-runtime.exe resume` CLI subcommand, and a token-gated
  loopback HTTP listener — the runtime's first-ever inbound network surface, armed only while a
  hand-over is pending). The resume is self-driven: the long-lived runtime process calls its own
  `execute_skill` handler the instant any signal fires, with no agent polling required. **Deferred,
  not built:** approve/reject and supply-a-judgement, the other two shapes — see the unchanged
  description below for what each still needs. **Known gap carried forward:** a `handover` step
  authored inside a `for_each` loop body has no compile-time guard yet (unwinding the loop on the
  pause loses the iteration cursor — the runtime propagates rather than silently corrupting, but
  nothing stops the authoring). 725 new/updated runtime tests, 13 new cloud pytest cases, all green.
- **Category:** Execution & Recovery / Builder / Product Strategy
- **Description:** A recorded, compiled, first-class step type marking a point in a workflow where a **human** — not a model — has to be involved, plus the runtime behaviour that pauses there and resumes afterwards. Three shapes, all authored rather than discovered at run time: **approve/reject** (run pauses, a person confirms, run continues or aborts); **supply a judgement** (run pauses, a person provides a value later steps consume — which category, which record, is this a duplicate); and **hand over** (a person takes over the live browser, does the part only they can do, and hands control back). The review is presented **in the Chromium instance the runtime is already driving on the customer's own machine** — the person sees the real page in the state the run left it in and answers there. No review UI in the cloud, no run state leaving the machine.
- **Why required:** `docs/PRD.md` §14.1 makes this current Horizon 1 scope, and §8 (*Human review points*) describes it as product capability — flagged there as being built, not shipped. It also reverses a previous product position: the Workflow Qualification Checklist used to treat a mid-flow human decision as a shape problem to be engineered around by splitting the workflow in two. That checklist has been revised, so the capability now has to exist to match what the PRD promises.
- **Business value:** opens the large class of real business processes that are automatable *except* for one approval or one judgement call — today those either get rejected during scoping or get split into two half-workflows with a manual gap between them that nobody owns. It is also the Horizon 2 prerequisite: a scalable human-review queue can only route review points that Horizon 1 recorded in the first place.
- **Technical value — build it as the human sibling of EXEC-13, not as a second mechanism:** EXEC-13 (AI Review Step) specifies exactly this pause → ask → consume-structured-answer → resume loop with Claude as the answerer, and documents in detail that the machinery already exists (the parked page in `runtime/server.js`, `PARK_TTL_MS`, the park-divergence fingerprint check, `resume_from` + `step_overrides` in `execute_skill`, and Human Edit's recorded-literal → named-runtime-input plumbing). A human review step is the same shape with a person as the answerer instead of a model. **Read EXEC-13 in full before scoping this** — its failure-handling section (timeout, invalid output, refusal, page drift), its bounded-retry requirement, its interaction with EXEC-12's retry budget, and its `on_failure` policy (`abort` default / `use_default` / `continue`) all apply here essentially unchanged. Two things differ and need their own design: the answer arrives from a person interacting with the live page rather than from a structured model response, so the "wait" is unbounded in a way a model call is not (`PARK_TTL_MS` as it stands is the wrong lifetime for a person who has gone to lunch); and the hand-over shape has no EXEC-13 equivalent at all, since it means deliberately yielding control of a page the runtime is mid-way through driving and then re-establishing that the page is still where the workflow expects it.
- **Interaction with EXEC-8 / PROD-3:** EXEC-8 already specifies a first-class "pause and hand to a human" state, triggered by rule or by recovery exhaustion, and defers to PROD-3 as the primary tracked item. That is the *unplanned* human handoff — something went wrong. This item is the *planned* one — the recording said a person belongs here. They should share one park/hand-off mechanism and one audit trail, and must stay distinguishable in telemetry, because "a person was needed" and "a person was needed because we failed" are different numbers and `docs/PRD.md` §12 now measures both.
- **Dependencies:** sequence after EXEC-12 (retry budget) for the same reason EXEC-13 does. Design alongside EXEC-13 and PROD-3/EXEC-8 rather than after them. Durable resumable state (EXEC-22) is not blocking for the attended case — a person at the machine can answer inside the park lifetime — but is required before a review can outlive the browser session.
- **Suggested order:** immediate. The PRD now describes it as current scope, which makes the gap between doc and product a live accuracy problem, not just a backlog item.
- **Complexity:** L — approve/reject is the small half and reuses EXEC-13's machinery almost wholesale; judgement input needs the typed input contract and schema validation; hand-over is the genuinely new part and carries the real risk (yielding and reclaiming a live page mid-run).
- **Success criteria:** a workflow authored with each of the three review shapes compiles, publishes, and replays on a customer machine; at each review point the run pauses and the person is prompted in the browser the runtime is driving, with the page in the state the run left it; a judgement value supplied by the person is bound as a named input and demonstrably changes a later step's behaviour; a rejected approval aborts cleanly with an audit record; a hand-over returns control to the run with the page re-validated before the next step acts; a review that is never answered times out per its configured `on_failure` policy and leaks no browser; the workflow remains testable in the Build Studio sandbox; and telemetry distinguishes a planned review from a recovery-triggered handoff.

### BUILD-28 — `drift_detected` is emitted, reaches the dashboard, and nothing ever acts on it
- **Category:** Builder
- **Description:** `runtime/app/drift.js` already does the hard part: before step 0 it checks the
  compiled `structural_fingerprint`'s landmarks against the live page and, when more than half have
  vanished, emits a `drift_detected` telemetry signal — pure resolver scoring, no LLM, advisory and
  never blocking. The signal reaches the fleet dashboard and **stops there.** Nobody is told, and
  there is no path from "this app was redesigned" to "here is what to do about it." The vendor finds
  out when the failures start.
- **Scope:** (a) route the signal to the workspace that owns the pack — a real notification, not a
  chart; (b) show it in the Build Studio against the affected workflow, with which landmarks are
  missing; (c) offer the two real remedies, re-record or fix the step's element in Human Edit, rather than leaving
  the reviewer to work out what a drift number means. Once **BUILD-26** exists this becomes a copilot
  turn: "6 of 9 landmarks are gone — this app was redesigned; want to walk the affected steps?"
- **Why required:** drift is the single highest-value early warning the runtime produces, because it
  fires *before* a run fails rather than after, and it is currently thrown away. The detection is
  already built and paid for; only the response is missing.
- **Business value:** "we told you your vendor's app changed before your automation broke" is a
  qualitatively different product from "your automation broke." It is also the clearest proof that
  the fleet telemetry is worth having.
- **Technical value:** closes the loop on machinery that already exists and is already correct.
  Related: **EXEC-2** (fleet durability flywheel), **PROD-11** (skill health dashboard),
  **EXEC-33** (an adjacent case of a recovery signal the dashboard does not classify).
- **Dependencies:** none blocking. The detector, the telemetry path and the dashboard all exist.
- **Complexity:** M — routing and UI, no new detection logic.
- **Success criteria:** a workspace whose target app has drifted is notified without opening a
  dashboard; the affected workflow shows which landmarks are missing; and the notification offers a
  concrete next action rather than a number.
- **Update (2026-09-12, EXEC-36):** `drift_detected` now also reaches the END USER running the
  skill — `run.js` surfaces it as a plain-language warning in `execute_skill`'s response text
  (the same channel EXEC-36 built for its own environment-mismatch check). This is orthogonal to
  scope (a) above, which is about notifying the *workspace/vendor* — still open. Scopes (b) and
  (c) are also still open.

### PROD-2 — Recordability pre-check (green/yellow/red compile-time score)
- **Category:** Product Strategy & Business-Risk Mitigation
- **Description:** A score shown during/after recording indicating how automatable the target product actually is, based on how dynamic/generalizable its screens are across accounts.
- **Why required:** turns "products that are too dynamic per-customer are out of scope" from an informal policy into a measurable, shown-to-the-vendor gate — the source doc frames this as preventing "the worst early-company event: a paying customer whose product was never going to work."
- **Business value:** avoids selling into accounts that will produce bad first impressions no matter how good the runtime is — protects both revenue (churn) and reputation.
- **Technical value:** small, self-contained addition on top of existing compile-time signal quality checks (`selector_filters.py`'s anchor-quality gates already compute something adjacent).
- **Dependencies:** none blocking.
- **Suggested order:** early, alongside PROD-1 — cheap and directly protects the same risk.
- **Complexity:** S.
- **Success criteria:** recording a workflow against a known-dynamic product surfaces a visible yellow/red warning before the vendor invests further in it.

### RT-2 — Recording capture depth
- **Category:** Runtime
- **Description:** Add first-class recorder support for typeahead/autocomplete, dynamic-table operations (sort/filter/paginate), and multi-step wizard composites — the interaction classes WorkArena research identifies as most commonly mis-captured. Also add per-signal confidence scoring at capture time (rather than reconstructing it later at compile time) and ~~conditional-state observation (recording whether an element was present/absent when the recording happened, feeding EXEC-1's conditional steps)~~ — **conditional-state observation done 2026-07-10** (`bridge.js::detectOptionalContainer` flags dialog/consent-banner interstitials as `optionality: "stochastic"` + `branch_hint`; human-gated confirm in Human Edit converts the step to a real `try_dismiss` branch via `confirm_optional_interstitial` — see `research-analysis/04-architecture/subsystems/recording-next-steps.md` Priority 2, `docs/TRD.md` §11.1). Typeahead/autocomplete, table ops, wizard composites, and capture-time confidence scoring remain unbuilt — confirmed via grep across `conxa_compile/recorder/`.
- **Why required:** these interaction types are exactly the ones enterprise SaaS workflows lean on heavily and where linear, naive event capture is weakest — under-capturing them pushes more of the burden onto compile-time LLM reconstruction and runtime recovery, both more expensive and less reliable than capturing the right signal in the first place.
- **Business value:** directly improves out-of-the-box reliability for the enterprise-SaaS workflows Conxa targets, without needing a customer to hit a failure first.
- **Technical value:** reduces compile-time LLM dependence (cheaper, more deterministic compiles) and gives EXEC-1's conditional steps something concrete to be compiled from. Also a prerequisite for PROD-7's connector-graduation idea, which needs the recorder to observe network calls behind each step.
- **Dependencies:** should follow EXEC-1 (conditional/branch steps) — capturing "this element was sometimes present" is only useful once the compiler/runtime have a conditional-step representation to compile it into.
- **Suggested order:** after EXEC-1 lands.
- **Complexity:** L — new recorder event types, new `bridge.js` capture logic, compiler-side handling for the new signal types.
- **Success criteria:** a recorded workflow with an autocomplete field, a sortable table, and a multi-step wizard compiles into steps that replay correctly without falling back to LLM reconstruction for basic structure; capture-time confidence scores are present in the compiled `IdentityBundle`.
- **Note (2026-07-10, from the recording.md design-vs-code review):** one already-captured signal is currently thrown away — `bridge.js::finalizeStateWithAfter` computes a `dom_diff` (interactive elements added/removed by each action) but nothing in Python consumes it (the `StateChange` model only keeps `before`/`after`, so the diff is dropped on parse; confirmed via grep). When RT-2's capture work touches `finalizeState`, either wire `dom_diff` into the post-condition distillation (`compare_state`/`validation_planner` currently diff only the coarse page fingerprints) or stop computing it. Full section-by-section status of the recorder design is in `research-analysis/04-architecture/subsystems/recording.md`.

- [ ] **EXEC-50 — agent span: a per-span domain allow-list and a runtime-minted confirm token (the fix for SG-24).** Added 2026-11-06 with the Browser-Use-style span. Today a span may `navigate`/`open_tab` to any http(s) address and `user_confirmed: true` is trusted from the MCP client. Default the allow-list to the recorded hosts, enforce it in `agent_span.js` on `navigate`, `open_tab` and link clicks, let the author widen it in the step form, and have the runtime mint a short-lived token when the person answers (so a manipulated model cannot invent one). See `docs/Security.md` SG-24.

- [ ] **EXEC-51 — an agent span inside a `for_each` fails closed; the old `ai_review` could sit in a loop body.** Found 2026-11-06 while removing `ai_review`: `run.js` re-threw its pause out of a loop body with the body's index, which looked wrong and was never tested, so the question span does not inherit that placement. If loops that ask a question per row are wanted, give the span a per-row park key and test it.

- [ ] **EXEC-52 — the span resume does not check that the page is the one it parked, and the park TTL (180 s, reset each round) can lapse between slow rounds.** Found 2026-11-06 (runtime review). `_resumeSpanStep` stores `pageFingerprint` and never compares it; a span budget can run to 1800 s. Decide whether a drifted page should re-ask (like the old review resume did) and whether the TTL should follow the span's remaining budget.

- [ ] **BUILD-75 — nothing warns a vendor that an older workflow still holds an `ai_review` step.** The step type was removed on 2026-11-06; such a workflow now fails at run time with "Unrecognized step type" and the editor no longer shows the step's old fields. Add a load-time check in Studio that names the step and offers to re-create it as a question span (prompt becomes the goal, schema and default carry over).

- [ ] **UPD-GATE-1 — scheduled runs never pick up a staged host update.** The scheduler daemon spawns its own exe, so the runtime's update gate (`runtime/app/update_gate.js`) deliberately exempts `_trigger: "scheduled"` runs; the daemon needs its own respawn-on-staged path.

- [ ] **BUILD-67 — `handlers/workflows.py` answerers (`_answer_agent_span`, `_answer_popup_choice`) call the router's vision route directly on a `CloudUnreachable`, so a hook in `call_llm` alone would miss them.** Found 2026-11-06 while adding the model ledger (Engine v2 C1). (`_answer_ai_review` was removed with the `ai_review` step on 2026-11-06.) `_answer_popup_choice`'s refusals are not counted: only the agent-span answerer, the second opinion, question wording, the chat router, change cards are. Count the two answerers' refusals in `model_ledger` the same way `check_span_answer` does.

- [ ] **BUILD-68 — `capabilities_needed` (`handlers/workflows.py`) and `execution_capabilities` (`skill_package_builder_output.py`) are two hand-written walkers that disagree.** Found 2026-11-06 (Engine v2 C4 had to edit both). The Studio one knows `outputs`, `run_if`, `date_offset`, `ask_missing`, `variant_branch`, `templated_click`, `fork_then` and now `agent_span`, but not `wait_until`, `clipboard` or `call_workflow`; the packager's one knows the reverse. One list, tested against the other.

- [ ] **BUILD-70 — `handover`, `for_each` and `extract` are insertable in the editor registry but missing from the renderer's `ADD_ACTION_OPTIONS`, and `types/workflow.ts` has no `handover_*` fields.** Found 2026-11-06 (Engine v2 C3 contract work). Decide whether the add menu should offer them or the registry should stop calling them insertable.

- [ ] **EXEC-54 — a decision-looking panel left open by the last step (not blocking, not in the recording) only becomes a warning.** Decided 2026-11-13: live runs should ask Tier B to classify it as notice or question (never click), and Studio tests/dry runs should hand it to the person as a code-generated question. Built so far: `fork.isBlockingDecision`, `completion.js` `leftOpen`, `run.js::leftOpenRecord` (warning + `proof.steps[i].left_open`). Missing: the Tier B classify-only entry and the test hand-over; a blocking stop also does not yet record whether the step's own proof held (`outcomeProven`).

- [ ] **EXEC-57 — the recorder does not yet save which request an action itself caused, so a pack cannot name its own request.** Runtime attribution works without it (background endpoints are learned from earlier steps, `evidence.js::ambientWatcher`), but an app that sends everything through one endpoint (one /graphql) is all background, so its requests prove nothing and the step then needs a text or fresh-look witness. Fix: have the recorder's post-action watch (`session.py`, `post_watch`) keep value-free `request_keys` (method + host + route template) seen after the action minus those seen before it, write them as `probe.templates` in `compiler/effects.py::_mine_checks`, and let `effect_probes.js::probeRequestChain` accept a template list (the single `template` match already exists). Note `navigation_effects.route_template` (path only, `:id`) differs from the runtime's `route_template.js` (host + `*`); use one format. Also open: a fork that matches "clean" when the recording only ever saw a popup (`clean.observed: false`) is not recorded against the preceding step yet.

- [ ] **BUILD-82 — `bridge.js` dialog context records `modal` but not the measured `blocks` fact.** The runtime now measures `blocks`; the recorder could store it so the compiler can tell a recorded non-blocking panel from a blocking one. Also: a Studio test that ran stale code is only reported as a progress line (`workflows.py`), not on the test card.

- [ ] **BUILD-83 — the recorder's post-action watch is cut by Stop and keeps words, not phrases.** Found 2026-11-14 in session `becce369`: the last step's `post_watch` ran 12.7 s, was `cut_by_stop`, had an empty `final_status`, and its `progress_words` mixed progress and finished words (`uploading`, `complete`, `maximized`, the file's own name). So the build learned no "finished" wording and the compile could not tell a settled tray from a working one. Fix: at Stop wait (bounded, plain line in the chat) until the last watch settles; keep each watched surface's sequence of states ("Uploading 1 item" → "1 upload complete") with the surface's role and label shape, and build `effect.words` from that. The "before" for a compile-time contrast check also needs a compact pre-action state serialised from `bridge.js` `state_probe` (today it is deleted before it is sent).

### EXEC-49 — One model for popups, faults and silent state changes (design: `docs/Popup-and-State-Handling.md`)
- **Category:** Execution & Recovery / Builder
- **Description:** Today only decision dialogs have a shared classifier and a branch shape. The design classifies every surface into six classes (obstruction, notice, benign decision, consequential decision, information request, fault, plus silent change), looks up provenance (recorded / app map / unknown) and applies one table across clarification, compile, runtime and Tier B. Gaps G1–G10 in §9 of the design: one classifier for every surface; value-free fork titles (today `fork.js::titleCompatible` compares the raw title, so a file name in the title makes a recorded popup "unknown"); "does it always appear?" and option-by-option answers in the pre-compile questions; option tails `rejoin`/`end`/`stop`; late-popup arming (also EXEC-44 item 2); a per-run loop guard; a fault probe that cancels without spending Tier B; a caution-only Tier B `verdict`; record-time context for toasts and inline errors; the class in field telemetry.
- **Status (2026-11-05):** G1–G10 built (runtime, compile, Studio, recorder, telemetry; see docs/Popup-and-State-Handling.md and TRD 10.1/11.4). G3 is built too (per-button choices before the compile, replayed onto the compiled option; after the compile, "it shows up every time" flattens a single-state fork into the recorded steps). **Still open:** counting Tier A dismissals toward the loop guard, a pause-resume test through server.js at tier 4, and a live run against a real app. The CI capability list in build-runtime-app.yml also lacks wait_until, clipboard and call_workflow (pre-existing). Nothing is committed yet.
- **Why required:** a recording is one path; without this, any other valid state looks like a selector failure, or an unrecorded popup is left alone until the next click fails.
- **Dependencies:** builds on EXEC-44 and APP-1; G3 changes the pre-compile fork-question rule written in CLAUDE.md (update that invariant when it lands). Three choices in the design's §10 need the owner's confirmation first.
- **Complexity:** L overall; suggested order G2 → G1 → G7 → G6/G5 → G3/G4 → G8 → G9/G10, each shippable alone.
- **Success criteria:** the §7 scenario table of the design passes as runtime + compile tests; an unrecorded fault never reaches Tier B; no decision popup is ever answered without an author's approval.

- [ ] **RT-17b — left open after the 2026-11-21 backlog run (fixed parts are in `Done.md`).** Describe `recovery_attempt`, `frames`, `sent_data` and the failure evidence field `steps_that_changed` in `docs/Backend-Schema.md` §4.1. With several matching iframes, `frames` lists all of them, not only the winner's.

### DOC-5 — Comprehensive review and updates to Backend-Schema.md for Workflow/SkillPack split
- **Category:** Documentation
- **Description:** Backend-Schema.md underwent routing-level updates during the Plugin→Workflow refactor (all `/api/v1/plugins/` → `/api/v1/workflows/`), but the data models section (§2 Plugin/PluginWorkflow/PluginAuth/PluginBuild/PluginInstaller → Workflow/SkillPack split) and ERD diagrams (§6) still describe the old Plugin entity structure with nested PluginWorkflow lists. The doc needs a comprehensive rewrite of the models section to show: Workflow (flat, 1 recording each), SkillPack (workspace-level, shared build/installer), and the KV namespace updates (`plugins` → `workflows`, new `skill_packs_meta` namespace). The ERD should be redrawn to show the new cardinality (N workflows : 1 SkillPack per workspace).
- **Why required:** Backend-Schema.md is the source-of-truth doc for the data contract; a stale doc creates confusion during implementation and review.
- **Business value:** high — prevents future bugs from misunderstanding the current data model.
- **Technical value:** high — keeps the contract doc accurate.
- **Dependencies:** depends on this refactor being complete (it is).
- **Suggested order:** soon — within the next doc-maintenance pass.
- **Complexity:** M — requires rewriting §2 (models), updating §6 (ERD), updating §7 (KV namespace map), and spot-checking §5 (API examples) to ensure all request/response bodies use updated field names.
- **Success criteria:** Backend-Schema.md §2–7 accurately describe Workflow/SkillPack models, KV namespaces, and the API contract with no references to the old Plugin entity structure.

### BUILD-9 — Dev deps manifest can pin an app layer older than the runtime code requires
- **Category:** Builder
- **Description:** Discovered while diagnosing the BUILD-8-adjacent stale-app-layer bug (2026-07-30, see `FIX.md`): the dev deps manifest pinned `app-v1.3.4`, built 2026-07-04, which was missing five files (`http_client.js`, `page_scripts.js`, `durable_context.js`, `config_edit.js`, `mcp_hosts.js`) that the current `server.js`/`sync.js` require to even start. A fresh dev machine that bootstraps deps without ever running `build-app-local.ps1` would download this pinned version and hit the same runtime failure the http/https fix was meant to close.
- **Why required:** the deps manifest is a silent trust boundary — nothing currently checks that a downloaded/pinned app layer actually contains the files the checked-out runtime source expects.
- **Business value:** low-moderate — mainly protects new-developer onboarding and CI-adjacent dev flows from a confusing "works on my machine" gap.
- **Technical value:** moderate — either bump the pinned dev manifest version, or add a build-time staleness check in `installer_builder.py::_stage_runtime_binary()` that diffs the staged app layer's `version.json` file list against a required-files constant and fails loudly instead of shipping an incomplete bundle.
- **Dependencies:** none.
- **Suggested order:** opportunistic; do before the next round of onboarding a new developer to Build Studio.
- **Complexity:** S (bump the pin) to M (add the staleness-check guard).
- **Success criteria:** either the pinned dev app-layer version is kept current, or a build-time check catches a staged app layer missing files the current runtime source requires, before it reaches an installer.

---

### RT-6 — `file_lock.js`'s claim phase is check-then-write, not atomic (no `O_EXCL`)
- **Category:** Runtime
- **Description:** Found during the same 2026-09-25 audit. `acquireFileLocks`'s claim phase (`_writeAll`) reads every lock file to confirm it's free, then writes all of them — two processes can both pass the free-check in the same window and both believe they hold the platform. The module's own `ponytail:`-style comment already flags this as a known, deliberate simplification (defense-in-depth behind the in-process `host_lock.js` map, not the sole guard).
- **Why required:** low severity today (the in-process map already prevents same-engine double-acquire; this only matters across two separate engine processes racing within the same poll window), but worth a real fix before cross-process concurrency is relied on for anything higher-stakes.
- **Complexity:** S/M — write with `wx` (fail-if-exists) instead of `w`, treating an `EEXIST` as "someone else just claimed it" rather than success.

### RT-7 — `canonical_json.js` doesn't provably match the cloud's Python `json.dumps(sort_keys=True)`
- **Category:** Runtime
- **Description:** Found during the same 2026-09-25 audit. The runtime's `canonicalJSON` (used for both telemetry evidence-chain hashing and manifest-signature verification) has no cross-language test vector against the cloud's Python signer. Known JS/Python divergences that could silently break signature verification fleet-wide: an integral float serializes as `50.0` in Python vs `50` in JS, exponent notation differs (`1e-07` vs `1e-7`), and non-BMP-character key sort order differs (Python compares by code point, JS string comparison is UTF-16-code-unit-based).
- **Why required:** a single float slipping into a signed manifest's `rollout`/`minimum_versions` from an admin form would make every client's signature check fail silently (see `manifest_manager.js`'s already-fixed string-percentage bug, this same audit, for how an unexpected type gets into that payload).
- **Complexity:** S — add a shared cross-language test vector (same input dict, assert identical output string in both `canonical_json.js` and the cloud's Python signer), and coerce numeric manifest fields to `int` server-side before signing as a belt-and-suspenders fix.

### RT-8 — Remaining items from the 2026-09-25 runtime legacy/error-handling audit
- **Category:** Runtime / Testing & Cleanup
- **Description:** A full audit of `runtime/` (this session, see `FIX.md` 2026-09-25 "Cleaned up old, unused code…") found substantially more silent-fallback and dead-legacy-shim instances than fit in one session's scope. Fixed: the highest-risk bugs (retry budget, `.first()`-of-many-matches clicking, check/assert step evaluation, closed-tab rebinding, update-gate/file-lock fail-open, scheduler input-decrypt/stale-command handling, telemetry spill, a missing `errors.js` shaping helper) plus dead-code removal in `locators.js`/`resolution.js`/`recovery.js`/`resolve_adapter.js`/`assertions.js`, plus the compiler-side `validation.assertions` gap (RT-5/RT-6/RT-7 above are the three follow-ups that got their own items). Still open, not yet fixed: `browser.js`'s corrupt-pack-fallback wording and plaintext-session-on-encryption-failure path, `skill_loader.js`'s silent corrupt-manifest drops, `policy_gate.js`'s unlogged signature-verification failures, `bootstrap.js`/`min_host_gate.js`'s missing per-reason messages, `host/cli_sync.js`'s always-exit-0 behavior, `version_manager.js`'s real-directory-at-`current` handling, `server.js`'s six duplicated early-return teardown blocks and four duplicated exit-teardown blocks (one already missing an `await`, per its own comment), dead legacy branches in `handlers.js` (`upload_intent`, `recovery.alternatives`) and `server.js` (the old `AppData\Local\Conxa\chromium` path, `input.json`, `published.workspace_id`/`tracking.company_id`), and `browser.js`'s unused `CONXA_LOGIN_SETTLE_MS`/`_successPrefix`/`_loginEntryUrl`/non-group `captureReAuth` leftovers.
- **Why required:** none of these are known-exploitable or currently reported as breaking a real run (unlike the ones fixed this session) — they're maintainability debt and lower-probability silent-fallback risk, not active bugs.
- **Complexity:** M — mostly mechanical per-file cleanup following the same pattern already established this session (see the four `fix(runtime)`/`refactor(runtime)`/`fix(compiler)` commits on this session's branch for the exact shape of each fix category).

### AUTH-10 — A same-host app whose success page is public could pass the signed-out-baseline check while actually signed out
- **Category:** Execution & Recovery / Authentication
- **Description:** `isSignedInAgainstBaseline` (see AUTH-9 in `Done.md`) treats "differs from the genuine signed-out baseline, and isn't itself login-shaped" as signed in. For an app whose sign-in and success pages share a host — and whose success page (or some other page the probe happens to land on) is ALSO publicly viewable when signed out, with a URL that doesn't match `/login`-style patterns and shows no password box — a signed-out probe could read as "signed in." Narrow in practice: GitHub's own `/login` always shows a password box when signed out, so this doesn't currently bite anyone; flagged because the mechanism makes it theoretically possible for some future app.
- **Why required:** correctness edge case in the new baseline-compare auth mechanism, not urgent — no known app currently triggers it.
- **Complexity:** S–M (would need a stronger baseline signal — e.g. an authenticated marker check similar to AUTH-8's `accountNameProbe`, run against the app's actual landing page — if a real site is ever shown to need it).
- **Partially mitigated by AUTH-13 (`Done.md`):** an app whose sign-in was *learned* (has a saved `auth_definition`) is not exposed to this gap by construction — the definition is built from a genuine LIVE-vs-OUT contrast and self-tested (OUT must not evaluate "yes") before it's ever saved. This item stays open for the app that has no learned definition yet (never connected under the new flow, or force-saved past a failed self-test) and still falls back to the plain baseline compare.
- **Also narrowed by AUTH-15 (`Done.md`):** the generic check now treats a login segment at ANY path depth as login-shaped (`LOGIN_PATH_RE`), which closes the case where a signed-out probe lands on a login-*shaped* page that merely differs from the baseline (Google's `/v3/signin/accountchooser`). What remains open is only the truly public, non-login-shaped success page described above.

### CLOUD-12 — `GET /api/v1/workflows/generations` is unreachable (route shadowed)
- **Category:** Cloud
- **Description:** Found 2026-08-19 while building the release system. `main.py` registers `workflow_router` (prefix `/workflows`) before `publish_router` (also prefix `/workflows`). `workflow_routes.py`'s `GET /{workflow_id}` matches first, so `GET /api/v1/workflows/generations` resolves to `get_workflow_detail("generations")` → 404 `"Workflow not found."`, never `publish_routes.get_installer_generations()`.
- **Why required:** currently harmless — `backend.py::_installer_generation()` catches the failure and falls back to `"v2"`, which happens to be the correct current default, so nothing user-visible is broken today. But the fallback silently masks the route being dead, and the intended behavior (admin-flippable default generation via `POST /admin/workflows/generations`) has no working read path to verify against.
- **Business value:** low today (masked by the fallback); would become a real bug the moment `current` is ever flipped away from `"v2"` — every Studio install would keep stamping the stale default with no visible error.
- **Technical value:** one-line fix (reorder router registration, or move `publish_router` before `workflow_router` in `main.py`), high value for closing a silent-failure gap.
- **Dependencies:** none.
- **Suggested order:** opportunistic — bundle with any other `main.py` router-registration change.
- **Complexity:** S.
- **Success criteria:** `GET /api/v1/workflows/generations` returns the generations payload, not a 404; a regression test asserts the route resolves correctly regardless of router registration order.

### CLOUD-16 — Untested cloud-backend routers
- **Category:** Cloud
- **Description:** Discovered during the 2026-09-17 conxa-cloud streamlining pass. Five routers/modules have zero test coverage (`app/api/job_routes.py` was deleted 2026-11-23, SG-28): `app/services/jobs.py` (149 lines, never imported by a test), `app/api/workflow_routes.py` (6 endpoints — list/create/delete workflows, SkillPack list/detail), `app/api/machine_binding.py`, `app/api/product_ownership.py`, and the `POST /entitlements/admin/plan` branch of `entitlement_routes.py`.
- **Why required:** these are real, reachable routes with no regression net — a change to any of them (including an unrelated refactor that happens to import through the same module) can silently break behavior with no test to catch it, unlike almost everything else in the 1550+-test suite.
- **Technical value:** closing this gap is mechanical (the existing `TestClient(app)` pattern used throughout `tests/test_*.py` covers all of these), not a design question.
- **Dependencies:** none.
- **Suggested order:** opportunistic — pick up alongside the next change that actually touches one of these files, rather than a dedicated sweep.
- **Complexity:** S per router.
- **Success criteria:** each listed router has at least one characterization test per endpoint (happy path + one auth/validation failure), matching the style already used for every other router in `tests/`.

### CLOUD-24 — Impact page shows "Change hourly rate" to people who cannot save
- **Category:** Cloud
- **Description:** Discovered during the 2026-09-29 Operations dashboard redesign. The Impact tab's "Change hourly rate" control is shown to every signed-in member, but `PUT /api/v1/tracking/roi-assumptions` requires `require_admin`, so a non-admin fills in the form and only then sees "Could not save. Updating these values requires an admin or owner role." `workflowsApi.ts`'s comment already claims "the UI hides the control for everyone else" — it doesn't.
- **Why required:** a control that always fails for a role is worse than no control; it also makes the comment in the API client wrong.
- **Technical value:** read the member's role (as Team/Settings already do) and hide the control for non-admins.
- **Dependencies:** none.
- **Suggested order:** opportunistic — next time the Impact tab or role plumbing is touched.
- **Complexity:** S.
- **Success criteria:** a non-admin sees the hourly rate as text with no "Change hourly rate" control; an admin's flow is unchanged.

---

### TEST-2 — Add dedicated test coverage for `packages/conxa-core`
- **Category:** Testing & Cleanup
- **Description:** `packages/conxa-core` has no test directory of its own — it's only covered indirectly, through `conxa-cloud/tests/` via the shared `pythonpath` set in `pytest.ini`. This works today because `conxa-core` is always installed alongside the cloud backend and Build Studio in the current monorepo layout.
- **Why required:** if `conxa-core` is ever versioned or published independently (a natural evolution for a shared foundation package installed by two separate systems), indirect-only coverage becomes a real gap — there'd be no way to verify the package works correctly in isolation.
- **Business value:** none today; this is forward-looking technical debt, not an active problem.
- **Technical value:** protects against a future refactor (splitting `conxa-core` out for independent versioning) silently losing test coverage in the process.
- **Dependencies:** none.
- **Suggested order:** low urgency — revisit if/when `conxa-core` independent versioning is ever seriously considered.
- **Complexity:** S/M depending on how much of the existing indirect coverage needs to be duplicated versus how much can just be relocated.
- **Success criteria:** `packages/conxa-core` has its own `tests/` directory with meaningful direct coverage of its public API, independent of the cloud test suite's `pythonpath` trick.

### TEST-5 — Studio test-sandbox staging: unguarded rmtree, unreaped kill, no request serialization
- **Category:** Testing & Cleanup / Builder
- **Description:** Found while root-causing the "Failed to point conxa-app/current" wedge (fixed 2026-08-01 — `_is_link()` was blind to junctions under the shipped Python 3.11 build, see `FIX.md`). Three adjacent weaknesses in the same code path were out of scope for that fix and left open:
  1. `stage_runtime_payload()`'s `shutil.rmtree(version_dest)` (`conxa_compile/conxa_runtime.py`, right before the `_ensure_junction` call) and the equivalent in `sync_skill_pack()` have no retry/backoff, unlike `_ensure_junction` immediately after them — a lingering handle on the *old* version dir raises a bare, unguarded `OSError` instead of the same defense-in-depth retry the junction repoint gets.
  2. `runtime_tool.py`'s `finally` block calls `proc.kill()` on the timeout path with no following `wait()` — the child is killed but never reaped, and the function returns before Windows confirms the handle is released; stdout/stderr pipes are also never explicitly closed.
  3. `backend.py`'s JSON-RPC dispatcher runs every request (including `cmd_test_workflow`) on its own daemon thread with no per-command lock or in-flight registry, and the renderer's "already running" guard (`PluginWorkflowTests.tsx`) is component-local — two workflow-test panels can both target the one singleton sandbox concurrently.
- **Why required:** none of these caused the wedge that was just fixed, but all three are latent causes of the *next* confusing sandbox failure — the kind of thing the last three (wrong-diagnosis) fix attempts were chasing.
- **Business value:** fewer "reinstall/retry" false alarms during workflow testing, which otherwise erode confidence in Build Studio during demos and onboarding.
- **Technical value:** small, well-isolated hardening — a backoff loop on the two `rmtree` call sites, a `wait()` after `proc.kill()` (+ explicit pipe close), and either a lock around `cmd_test_workflow` or a sandbox-directory-scoped mutex.
- **Dependencies:** none.
- **Suggested order:** opportunistic — pick up if sandbox flakiness resurfaces after the 2026-08-01 fix, since that fix removes the only known trigger.
- **Complexity:** S.
- **Success criteria:** a killed-mid-test runtime process is confirmed reaped before the next `stage_runtime_payload()` call; both `rmtree` call sites retry past a transient lock the same way `_ensure_junction` does; two concurrent `test_workflow` calls against the same sandbox no longer race.

### TEST-8 — `check_app_session_sync` leaks its probe thread/browser on timeout
- **Category:** Testing & Cleanup / Builder
- **Description:** Found while root-causing a compile that hung forever with no error (fixed 2026-08-15 — see `FIX.md`). The freshness probe in `conxa_compile/recorder/session.py` used to run unbounded on every Group Page open and could wedge the whole backend; it's now bounded with `thread.join(timeout_s)` and only called from the recording gate. But a timed-out probe thread — and the Playwright driver + headless browser it launched — is not cancelled, only abandoned (`daemon=True` just stops it blocking process shutdown). A backend that repeatedly hits this timeout (e.g. a saved session whose target site is consistently unreachable) accumulates leaked driver processes for the life of the backend.
- **Why required:** the bounding fix (this session) closes the reported freeze; this item tracks the residual resource leak on the timeout path, which is real but strictly less severe — it degrades over many repeated timeouts rather than hanging on the first one.
- **Business value:** avoids a slow memory/process-handle creep in long-running Studio sessions against a flaky or unreachable auth target.
- **Technical value:** the fix is kill-able subprocess isolation for the probe instead of an in-process thread — `sys.executable` is the backend exe in frozen builds, so it's not a one-liner; needs a small helper script or a `multiprocessing.Process` that can be `.terminate()`d on timeout.
- **Dependencies:** none.
- **Suggested order:** opportunistic — pick up if leaked-process reports surface from a long-running Studio install.
- **Complexity:** S.
- **Success criteria:** a probe that times out leaves no Playwright driver or headless browser process still running a few seconds later.

### TEST-9 — Cloud frontend's Dialog/AlertDialog/Sheet overlays have the same missing-forwardRef bug
- **Category:** Testing & Cleanup / Cloud Frontend
- **Description:** Found while fixing the identical bug in Build Studio (this session, 2026-08-15 — see `FIX.md`): `conxa-cloud/frontend/src/components/ui/{dialog,alert-dialog,sheet}.tsx` define their `*Overlay` component as a plain function, not `React.forwardRef`. Confirmed by grep (not yet fully read) to be byte-for-byte the same shadcn-template shape as the Build Studio files before this session's fix, and `conxa-cloud/frontend/package.json` pins the same `radix-ui@^1.4.3` whose `DialogPortal` clones + attaches a ref to every direct Portal child. Every `*Content` component in that app (`DialogContent`, `AlertDialogContent`, `SheetContent`) passes its `*Overlay` sibling into `*Portal` the same way Build Studio's did, so opening any of them will log "Function components cannot be given refs" the same way.
- **Why required:** same root cause, same fix, different app — not touched in this session because it wasn't the app that logged the reported warning and this session's scope was Build Studio only.
- **Business value:** none directly (console-only warning, not a visible bug) — cosmetic/hygiene, but a very cheap fix.
- **Technical value:** removes a recurring console warning and restores the ref Radix's Presence needs to track each overlay's exit-animation completion.
- **Dependencies:** none — the fix is the exact same 3-file pattern already applied in `conxa-builder/electron/renderer/src/components/ui/{alert-dialog,dialog,sheet}.tsx`, just mirrored onto the cloud frontend's copies.
- **Suggested order:** opportunistic — bundle with any other cloud-frontend UI pass.
- **Complexity:** S.
- **Success criteria:** all three `*Overlay` components in `conxa-cloud/frontend/src/components/ui/` are `React.forwardRef`; opening a Dialog, AlertDialog, and Sheet in that app logs no ref warning.

### EXEC-23 — Recorder coverage checklist from browser-use's ClickableElementDetector
- **Category:** Execution & Recovery
- **Description:** Mine browser-use's `ClickableElementDetector.is_interactive` heuristics (`research-analysis/05-reliability/per-tool/browser-use.md` §"What Conxa should adopt", item 3) into the Build Studio recorder/compiler as *recording-coverage assertions* — a checklist of interactable shapes the recorder must recognize so it never silently fails to capture a target: JS click listeners with no DOM signal (CDP-detected `@click`/`onClick`/`(click)` handlers — the single most valuable heuristic, covering div-buttons and icon-only targets), `label`/`span` wrappers containing form controls ≤2 levels deep (Ant-Design-style radio/checkbox wrappers), AX state properties (`focusable`/`editable`/`checked`/`expanded`, with `disabled`/`hidden` as negative signals), icon-sized elements (10–50px box with class/role/aria-label), and a `cursor:pointer` fallback. Use strictly as a *completeness checklist at record/compile time*, never as resolution logic or element identity.
- **Why required:** with Tier B now grounding on a ranked indexed digest of interactive elements (`runtime/app/candidate_digest.js`, 2026-08-25), anything the recorder failed to capture as an interactable is also missing from that digest — recording gaps now directly shrink the recovery candidate pool, not just the primary path.
- **Business value:** fewer silently-missed clicks on custom-widget sites; stronger compiled packs.
- **Dependencies:** none hard; pairs naturally with future EXEC-3 vision work (the same detector informs what belongs in a digest vs. needs pixels).
- **Complexity:** M — CDP listener detection in the recorder bridge + compile-time warning when a clicked target has only positional/class identity (compile report signal).
- **Success criteria:** recording a click on a div-button that has only a JS click listener (no role/text/testid) produces either a captured step with a usable identity bundle or an explicit compile-report warning — never silence.

### EXEC-25 — `beforeunload` confirmations unhandled on record and replay
- **Category:** Execution & Recovery
- **Description:** Discovered while fixing the alert/confirm/prompt auto-close bug (see FIX.md, 2026-08-26). `session.py::_on_dialog` now holds `alert`/`confirm`/`prompt` open and asks the Studio, but a `beforeunload` "Leave site?" confirmation is a different Playwright surface entirely (there is no `page.on("dialog")` event for it in the recorder's current wiring — Playwright just auto-dismisses it) and was left untouched. A recording that navigates away from a page with unsaved-changes protection will silently lose that confirmation step, and replay has no handler for it either.
- **Why required:** any site with a "you have unsaved changes" guard (most form-heavy SaaS admin pages) can silently drop a step during recording, with no error surfaced anywhere.
- **Business value:** correctness for a category of sites (anything with an unsaved-changes guard) that's common in the SaaS admin tools Conxa targets.
- **Dependencies:** none hard; would likely reuse the same "hold + ask the Studio" plumbing this fix introduced (`on_js_dialog_request`/`resolve_js_dialog`/`_drain_js_dialog_sync` in `session.py`) if Playwright exposes enough control over the navigation to make that safe.
- **Complexity:** M — requires confirming what control Playwright actually gives over a `beforeunload` prompt (it may not be interceptable the same way as `dialog`) before any implementation can start.
- **Success criteria:** recording a navigation off a page with an unsaved-changes guard either records an explicit step for the choice made, or the gap is documented as a known, intentional limitation with a clear reason why.

### EXEC-6 — `[UNVERIFIED]` Frame/shadow recovery hardening
- **Category:** Execution & Recovery
- **Description:** A second batch from the same top-50 list, specifically about iframe and shadow-DOM edge cases: forbid XPath for shadow targets at compile time and record the shadow host-path instead (#17); a multi-signal `FrameFingerprint` plus a frame-level recovery sub-tier for when a frame's id drifts (#18); a closed-shadow escape hatch (AX role+name → CDP pierce → vision, for closed shadow roots that hard-fail today, #24); frame/shadow-aware verification so post-condition checks read *inside* the correct frame/shadow boundary instead of false-passing or false-failing across it (#27); a wait-for-frame-attached gate for dynamically-injected iframes (#39); and a wait-for-shadow-upgrade gate for web components not yet upgraded when first queried (#40).
- **Why required:** iframe- and shadow-DOM-heavy enterprise products (Salesforce, ServiceNow, and similar) are explicitly called out in the research corpus as the hardest part of enterprise automation and a determinism-*and*-enterprise-moat item (`research-analysis/03-insights/master-insights.md` D3) — but today only the basic "iframe chain preserved verbatim" invariant is enforced; these finer-grained edge cases aren't yet handled.
- **Business value:** directly improves reliability on exactly the enterprise SaaS products (heavy iframe/shadow use) that are Conxa's target market.
- **Technical value:** builds on the already-enforced "iframe chain preserved verbatim" invariant (`session.py`) rather than replacing it — this is the next layer of edge-case hardening on top of an already-solid foundation.
- **Dependencies:** benefits from EXEC-1 landing first (the same conditional-step machinery is useful for "wait for frame attached"-style gating).
- **Suggested order:** per `build-order.md`'s sequencing, this is "build third" — after the verified floor and the action-correct handlers (EXEC-5), alongside the autonomous-recovery work (EXEC-4).
- **Complexity:** L — six related but individually-scoped fixes across the compiler (shadow host-path recording), the resolver (`FrameFingerprint`), and the recovery cascade (CDP pierce escape hatch).
- **Success criteria:** a recorded workflow targeting an open-shadow-DOM component (e.g., a Salesforce Lightning Web Component) survives a shadow-host id change without falling back to XPath; a closed-shadow target that hard-fails today is recoverable via the CDP escape hatch.
- **Progress (2026-09-04):** the recording half of #17 landed and is confirmed end-to-end — `bridge.js` now actually populates `shadow_path` by walking `getRootNode().host` chains (previously only the fragile `::part(`/`:host(` string-sniff fallback in `build.py` populated it, so real shadow-DOM clicks recorded `shadow_path: []`), and it falls back to the shadow host's own text/aria-label when the shadow-internal element being clicked has neither (found via a real `shoelace.style` `<sl-button>` repro — see `docs/archive/testing-history/02-WORKFLOWS-PASSED.md` **P-8**). The compiler no longer trusts a shadow-sourced `css-structural`/`css-id` signal's `unique_at_compile` stamp either (its 0-match count from the shadow-blind HTML snapshot was being masked as "verified unique" instead of "unverifiable"). A fresh manual record → compile → replay against `shoelace.style/components/button` passed, compiling the shadow-DOM button click to a unique `role=button[name="Primary"]` selector at 0.95 confidence. #18 (`FrameFingerprint`/frame-level recovery sub-tier), #24 (closed-shadow CDP pierce), #27 (frame/shadow-aware verification), #39 (wait-for-frame-attached), and #40 (wait-for-shadow-upgrade) remain open.

### EXEC-48 — Follow-ups after the new blocks (`ai_review` data, `wait_until`, clipboard, `call_workflow`)
- **Category:** Execution & Recovery / Build Studio
- **Description:** EXEC-47 (`Done.md`) shipped the first version. Left open on purpose: (1) `ai_review_attach` shows text files only, a PDF or other binary is not shown; (2) `run_if` has only `not_empty` / `equals` / `not_equals`, so a number cannot be compared, and `if_present` / `outcome_fork` still probe the page rather than a model's answer; (3) `wait_until` cannot wait for a clock time or longer than 120 s (that is the scheduler's job), and `scheduler_daemon.js` calls `execute_skill` with no timeout, so the MCP SDK default of 60 s may already cut a longer scheduled run short, unchecked for the runtime's bundled SDK; (4) a sign-in expiry inside a called workflow is reported as a plain failure and not auto-retried (a called step has no resume point); (5) the "Call another workflow" form takes the workflow id as text, with no picker of the workspace's workflows and no check against them while editing (the build checks it); (6) mark inputs as secret and refuse them in `clipboard_write` and `ai_review` prompts, and offer "restore the previous clipboard after the step" (`docs/Security.md` SG-22); (7) Studio test: the destructive-step guard cannot pause inside a called workflow, so a test of a caller whose callee has a destructive step needs the guard off.
- **Why required:** each is a known limit of the first version; none blocks it.
- **Complexity:** M (each item is S-M on its own).

### RT-3-CAP-SIZING — Derive the concurrency cap from machine specs instead of a flat number
- **Category:** Runtime / MCP / Execution & Recovery
- **Description:** `CONXA_MAX_CONCURRENT_RUNS` defaults to a flat `5` regardless of the host
  machine's specs — same number on an 8GB laptop and a 64GB workstation. Considered and
  deliberately deferred during RT-3 follow-up: a *default* derived from `os.totalmem()` at process
  startup (e.g. roughly one run per 1.5–2GB of total RAM, clamped to a sane min/max like 2–8),
  still overridable via the env var for IT-managed fleets. A **live** per-call resource check
  (e.g. `os.freemem()` at admission time) was explicitly ruled out, not just deferred: it makes
  admission non-deterministic (the same call can pass or fail depending on what else is open on
  the machine at that instant) and doesn't protect against a run's memory footprint growing after
  admission; `os.loadavg()` is also unusable for this on Windows (always returns `[0,0,0]` —
  a known Node.js limitation), so there is no reliable live CPU signal to gate on at all.
- **Why required:** a flat cap either wastes headroom on a well-specced machine or risks OOM on a
  modest one; each concurrent run is a full Chromium instance (~300–500MB+).
- **Suggested fix:** compute the default at startup from `os.totalmem()` (one-time, not
  per-call — keeps admission deterministic), clamp to a min/max range, keep
  `CONXA_MAX_CONCURRENT_RUNS` as the override for anyone who wants to set it explicitly.
- **Dependencies:** none blocking.
- **Suggested order:** low priority — revisit if fleet telemetry shows the flat default is a real
  bottleneck (refused-past-cap events) or a real risk (OOM reports) on either end of the spectrum.
- **Complexity:** S.
- **Found via:** direct founder question (2026-08-22) — "can we cap concurrency to whatever the
  laptop supports instead of a fixed number?"

- [ ] **CLOUD-28 — left open from CLOUD-26 (DT15-4, 2026-11-21).** (1) `/entitlements/current` still costs ~86 ms at 500 workspaces: eight reads per request of the one shared `saas/metadata` document (~8 ms each), which grows with every workspace; splitting it is the existing CLOUD-2 debt. (2) The filesystem store still parses every file in a namespace on each list (7 s per call at 500 workspaces); dev-only, left alone. (3) Measured on a local Postgres 16 only; not with Render's network latency, other Postgres versions or concurrent multi-worker load. (4) `users[*].updated_at` and `workspaces[*].updated_at` now mean "last changed", not "last seen"; nothing in the backend reads them, check before a dashboard does.

### BUILD-64 — Count what the other model guards drop (follow-up to the understanding-check ledger, 2026-11-05)
- **Category:** Builder
- **Description:** `conversation/timeline_understanding.py::validate()` now counts every drop under a stage and rule (`validation_report` in `understanding.json`), grades the answer and retries a weak one once. The other model guards still drop silently: `llm/workflow_semantics.py::_validate_findings`, `conversation/clarify.py::apply_reworded`, `llm/workflow_intent.py::_graph_from_raw`, `conversation/harness.py::map_free_text_to_choice` and the post-compile `conversation/understanding.py::validate`. The workflow graph artifact marks each as "Not counted".
- **Suggested fix:** move `_log`/`_count` out of `timeline_understanding.py` into a shared module, give each guard an optional `report` argument and save it beside what it checks (`second_opinion.json`, the compile report). Do this once the first `eval_understanding.py rates` run on real recordings (none on disk yet) shows whether the `WEAK_*` thresholds need tuning and whether the ledger earns its keep.
- **Complexity:** M.

### BUILD-62 — Second architecture audit (2026-11-05): patches that moved or were missed
- **Category:** Builder / Runtime / Cloud
- **Source:** `docs/Architecture-Audit-2026-11-05-Patches-vs-Structure.md`.
- **Left:** (1) Partly done 2026-11-05: `cause_source` (`browser` for history-API route changes, `clock` for the rest) and `decided_by` in the compile ledger; spike results in `docs/Backend-Schema.md` next to `cause`. Left: fragment changes, the interaction window and the redirect rule still use `_NAV_INTERACTION_WINDOW_S`, and Drive's second committed navigation is unexplained; needs a real Drive recording (delete `_LEGACY_WINDOW_S` when ledgers show no `legacy_clock`). (2) ~~The sign-in path question was answered in about nine places~~ done 2026-11-05 (`conxa_core/login_paths.py` + `runtime/app/login_paths.js`, parity test, fixture columns `auth_failure` and `capture_reject`; `classify_login_flow` deleted). Not run: `runtime/test/gate_replay.js` (needs the host exe). (3) ~~`DESTRUCTIVE_TOKENS` English words~~ done 2026-11-05 (policy data + `destructive_cases.json` fixture + a `confirm_before` question for a click that precedes a decision popup). (4) ~~"Same site" defined four ways~~ done 2026-11-05 (`conxa_core/site.py`: `same_host` and `site_of`, vendored Public Suffix List; the runtime cookie-domain rule is a different question and stays; `build._site_of` is a title helper and stays). (5) ~~Model-specific special case in `router.py` and the per-task `max_tokens` chain~~ done 2026-11-05 as tables (`router._MODEL_REQUEST_EXTRAS`, `client.TASK_OUTPUT_BUDGET`). Left: retry once with a bigger budget when a reply is cut off (`finish_reason == "length"`); the understanding call already retries an unusable reply itself, so this waits for evidence it is needed. (6) ~~Date picks entered only through `CALENDAR_ROOT_SELECTORS`~~ done 2026-11-05: `bridge.js::_looksLikeMonthGrid` also recognises a month grid by shape (28+ distinct day numbers plus a month-year header) when the click started on a day number; the class list and `role=grid` stay as hints. Known limit: a field-less booking calendar has the same shape and is still read as a picker (no field value to check).
- **Complexity:** M–L.

### BUILD-61 — What the architecture audit (2026-11-03) left open
- **Category:** Builder / Recorder / Compiler
- **Source:** `docs/Architecture-Audit-Patches-vs-Structural-Fixes.md`. Done 2026-11-04: login drop (stateful, ledgered, shared fixture), per-pass compile switches, shortcut-tail fixture + `OPTION_CONTENT_TAGS` parity test, gap-note rule in code, whole-word ephemeral anchors, recorder bridge-ready announcement with probe back-off; and, second pass the same day: navigation provenance (every `manual_navigate` tagged `action`/`redirect`/`user`, compiler decides by the tag; untagged old sessions keep the 5 s rule), upstream drops in the compile ledger (`upstream_dedupe`, no values), a review step with no index is skipped instead of landing on step 0, date picks judged by the field's before/after value, anchors flagged `ephemeral` by structure (alert/status region, fixed non-landmark), runtime a11y name no longer truncated to 80 for an exact text and inner_text over 80 chars is not a name (matches Python).
- **Left:** (1) **Delete the timing fallbacks** once a real Drive recording confirms the tags: `navigation_effects._LEGACY_WINDOW_S` for tagged data, the `flag_noise` duplicate-goto branch. Also unconfirmed: what produces the duplicate goto after a new tab. The CDP `reason` of `Page.frameRequestedNavigation` is still ignored (page-requested redirects never emit). (2) ~~Positional passes~~ done 2026-11-05 (`compiler/step_events.py::events_for_steps`; `_build_image_by_step_key` no longer exists). Outcome forks and second-opinion removals are not in `compile_report["dropped"]`. (3) A date re-pick of the value already in the field reads as "unchanged" and stays a plain click (fails closed); `CALENDAR_ROOT_SELECTORS` still matches by class substring as the entry gate. (4) Ephemeral anchors: the English keyword list remains the fallback for old recordings; `role=alert/status` elements are not anchor candidates themselves (only flagged when picked). (5) ~~Name matching~~ done 2026-11-05: `runtime/app/accessible_name.js::fingerprintName` is used by `resolver.js` and `cascade.js` and checked against `identity_bundle.py` by `fingerprint_name_cases.json`. Left: the CSS depth (6) and selector length (220) limits in `selector_filters.py` are still unnamed tuned numbers. (6) The god files (`session.py`, `bridge.js`, `server.js`, `build.py`, `browser.js`). (7) **Manual checks nobody has run:** a recording against a page that re-creates an iframe (HubSpot-style) — read `slowest_frame_probes` in `recorder_diag.json`; a recording that signs in mid-way (`login_drops.json`, the "sign-in page" line in chat); a Drive load plus a deliberate same-host navigation within 5 s (`cause` in `events.jsonl`); a React date picker versus a calendar-app click.
- **Complexity:** M–L.

### TEST-10 — Move per-event diagnostics off the recorder's hot path; remove dead a11y-capture thread
- **Category:** Testing & Cleanup
- **Description:** Found during an earlier recording-flicker investigation, neither is the flicker's cause, both still open. (1) `_rewrite_events_jsonl` (`conxa_compile/recorder/session.py`) calls `_write_diagnostics_sync` on **every recorded event** — a `frame.evaluate()` per frame on the page plus `frame_element()` + 2 more evaluates per subframe, and a full `events.jsonl` rewrite from scratch — when it's a diagnostics dump that only needs writing once, at session end (which already happens separately in the shutdown path). (2) `_capture_a11y_async` (same file) spawns a daemon thread per recorded event to call `page.accessibility.snapshot()` — an API Playwright removed; installed version is 1.58.0, confirmed via `hasattr(Page, 'accessibility')` returning `False`. Every call raises `AttributeError` instantly, swallowed by a bare `except`, so `settings.snapshot_capture_a11y` does nothing and every event pays for a wasted thread.
- **Why required:** both scale with recording length and page complexity for zero benefit — (1) is O(n²) CDP traffic over a session, (2) is pure waste.
- **Business value:** none directly; performance/hygiene.
- **Technical value:** removing (1) also reduces per-event latency (fewer synchronous CDP round-trips on the path that decides how quickly a click gets recorded); removing (2) deletes a permanently-broken code path (and its `_last_a11y_capture_time`/`_a11y_skip_count` state) before some future compatibility issue makes its failure mode less obviously silent.
- **Dependencies:** none.
- **Suggested order:** opportunistic.
- **Complexity:** S.
- **Success criteria:** `_write_diagnostics_sync` runs once per recording session, not once per event; `_capture_a11y_async` and its call site are removed (or, if a11y capture is still wanted, reimplemented against whatever the current Playwright version's actual accessibility API is called).
- **Partially resolved 2026-09-01:** item (2) — `_capture_a11y_async` is fixed, not removed, per the "reimplemented" branch above; see `~~BUILD-10~~` for the implementation. Still one thread per event (unchanged scope — the thread+2s-timeout structure is what isolates a slow/hung call, not incidental), but it now does real work instead of instantly raising and being swallowed. Item (1), the per-event diagnostics dump, is untouched — still open.

---

## LATER — after the plan works (20 remaining)

Full text of each is in the archive file. Horizon 2/3 (our own model, operational intelligence) are set aside until the plan above works (Positioning §16); the rest is scale, enterprise packaging or refinement nobody needs yet. Pull an item back into a tier above when a customer or a test run needs it.

- CLOUD-1 — RBAC / SSO / tenant isolation (enterprise plumbing)
- BUILD-1 — Compiler IR (CIR) + reproducible, pinned compiles
- BUILD-18 — Learned classifier for pipeline judgment calls (dedupe/variable-detection/hover-vs-click), fed by human-correction telemetry
- BUILD-121 — Conxa finds the steps that need thinking, instead of a person placing them by hand
- BUILD-31 — Durability scores are hand-set priors, never measured against real page mutations
- EXEC-2 — Fleet durability flywheel automation
- EXEC-5 — `[UNVERIFIED]` Action-correct interaction handler library
- EXEC-9 — Dataset-grade telemetry: structure resolution/drift/repair events for future compile-time priors
- APP-1 — App maps: finish the learned map of each web app (phase 8)
- CLOUD-7 — Server-side build-queue priority
- EXEC-22 — Durable, resumable execution state
- ARCH-5 — Work-item abstraction: make a unit of work addressable, not just a workflow invocation
- ARCH-6 — Process-level metadata and the workflow dependency graph
- PROD-20 — `[DECISION]` Horizon 2 / Horizon 3 open questions — **4 of 6 decided 2026-08-21; 2 remain**
- PROD-9 — Trust & GTM: open-source safety-critical runtime code + security whitepaper + IT admin console
- PROD-10 — SOC 2 / ISO 27001 + enterprise packaging
- EXEC-8 — Structured Tier-5 human handoff + rule-triggered destructive escalation
- EXEC-7 — Selector-scoring & misc reliability refinements
- BUILD-72 — dashboard badge for skills with `uses_agent: true`, and the Heal loop / ring release (Engine v2 C5, C6).** Engine v2 C4 writes `uses_agent` into the manifest and refuses to schedule such a skill, but nothing shows it to the vendor or a customer. C5 (Studio reads per-step repair counts from the cloud's drift queue and proposes a signal-reorder patch) and C6 (three-run test, ring release by `rolloutBucket`) were not built in this round; the plan is in the "Conxa Engine v2" artifact.
- BUILD-63 — Split the god files (audit B9, deferred 2026-11-05)
