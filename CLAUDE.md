# CLAUDE.md

Guidance for Claude Code in this repository. Detail lives in `docs/`; this file holds only what you need on every task.

## What this is

Conxa learns a browser task by watching a person do it once, then does it the same way every time, on that person's own computer. Companies use it to automate their own repetitive browser work. Market: any regulated small or mid-size office doing repetitive browser work that cannot hand its data to an AI company, worldwide (banks, insurers, healthcare billing, logistics, HR and payroll). Starting market: accounting firms and stockbrokers in India, on GST, Income Tax, MCA, TRACES, NSE, BSE. Promise: *"Show it once. It runs on your computer, the same way, every time."* Product strategy: `docs/PRD.md`. How it works: `docs/TRD.md`.

One app, called Conxa, for everyone (Windows; Mac built, never tested on a real Mac): a person builds and runs workflows in it, and what they see depends on their role and groups. An author records a workflow, answers its questions, tests it and submits it; an admin approves it and releases it to groups; every computer in those groups gets it. Staff run it by button, form, spreadsheet, chat or schedule. The cloud coordinates (sign-in, approval, sync, audit, billing, AI proxy); it never records, compiles or executes. There is no separate run-only app, no per-company installer, and no link to outside AI apps.

**Product rules** (`docs/PRD.md` §15; each code-level form is in Key invariants below):
- **Reliable over impressive.** Simple and medium tasks that always work, climbed one level at a time (`PRD.md` §8). Reliability comes from a coded rule for each small situation, not from more AI.
- **No AI while a task runs.** AI helps build a workflow, prepare a run (read a list, a request in words) and fix a failed run, the last only after the person says yes. The steps themselves never call a model.
- **Ask, don't guess.** If a person is watching, ask. If nobody is, stop safely and alert. Never answer a consequential question on anyone's behalf.
- **The customer's data stays with the customer.** A run sends the cloud only an audit line (who ran what, when, whether it worked). The admin picks the AI for building and, separately, for everyday help; nothing ever falls back to Conxa's AI without the admin's say.
- **The admin decides** who gets what, which AI is used, and which changes go live, AI fixes included.
- **Never in the way.** Built for an ordinary 8 GB laptop: own browser, never the person's mouse, keyboard, focus or clipboard, low priority, one run at a time per computer by default.
- **Never claim "100% reliable" or "fixes itself every time"** in product text; state measured numbers.

| Part | Path | Role |
|---|---|---|
| Shared core | `packages/conxa-core/` | Python package `conxa_core`: settings (`SKILL_` env prefix, `config.py`), DB, models, storage, LLM router |
| Conxa app (code name Build Studio) | `conxa-builder/` | Electron + React renderer, Python stdio backend (`python/backend.py`, `handlers/`). Build, run, chat, lists, schedules. Local pipeline in `python/conxa_compile/` |
| Cloud | `conxa-cloud/` | FastAPI backend (Render) + Next.js dashboard (Vercel): LLM proxy, hosting, telemetry, billing. Tests in `conxa-cloud/tests/` |
| Runtime | `runtime/` | Node engine the Conxa app drives over stdio: host exe (`bootstrap.js`) + independently updated app layer (`server.js`, `run.js`, `resolver.js`, `cascade.js`…) |

## Who we build for

Three roles use Conxa inside a company: the **admin** (usually one; an admin can make more: access, approval, AI choice, audit trail), **authors** (teach and test workflows) and **staff** (run them). Conxa is built first for non-technical people, and lets technical people go deeper and take more control. Apply this to every user-facing change:

- **The default path needs no technical knowledge.** Record, answer questions, test, publish and install must all be finishable without reading a selector, a log or a config file.
- **Default wording is plain.** Screens, chat messages, questions and errors use everyday words. No selectors, step IDs, stack traces or internal names unless the person opens a detail view.
- **Depth is opt-in, never removed.** Technical controls (Human Edit, step details, raw values, logs, advanced settings) sit one click behind the simple view. Do not delete or hide a power-user control to simplify a screen; move it behind a "details" or "advanced" layer instead.
- **Both paths reach the same result.** Anything a technical person can do in the editor, a non-technical person should be able to ask for in plain words in chat, and the reverse. Neither path may silently skip a safety rule the other enforces.

## Docs — read the relevant one before non-trivial changes

- `docs/README.md` — the map of `docs/`, and the rules for writing there.
- `docs/PRD.md` — what Conxa is, who pays, why; owner decisions and open questions (§16).
- `docs/TRD.md` — index of the architecture reference; one file per section in `docs/trd/` (recorder, compiler, runtime, auth, API, recovery cascade). `TRD §10.5` is in `trd/10-execution.md`.
- `docs/App-Flow.md` — end-to-end user flows.
- `docs/Backend-Schema.md` — index of data models, API contracts, KV namespaces, telemetry events; one file per section in `docs/schema/`.
- `docs/UI-UX-Brief.md` — every screen. UI changes also read that app's `PRODUCT.md` + `DESIGN.md` (`conxa-cloud/frontend/`, `conxa-builder/electron/renderer/`).
- `docs/Security.md` — security gap tracker (SG-xx). `docs/Auth-and-Updater.md` — auth and both auto-updaters. `docs/Audit-and-Control.md` — admin control and audit trail.
- `docs/archive/MDs/Popup-and-State-Handling.md`, `docs/archive/MDs/Understanding-First-Harness.md` — popup and understanding-first designs.
- `docs/cost_model.md` — LLM cost decisions. `SHIP-GUIDE.md` — releases.
- `docs/testing/` — the pilot gate, pilot bugs and replay scripts. `docs/business/` — pitch deck and investor answers.
- `TODO.md` — the backlog. `Done.md` — completed items.
- `docs/archive/` — history only. Read `docs/archive/MDs/refactors/PHASE_4_REFACTOR_REPORT.md` before trying to split `config.py` again.

## Working Principles

1. **Think before coding.** State assumptions. If multiple interpretations exist, surface them — don't silently pick one. If a simpler approach exists, call it out. If something is unclear, stop and ask.
2. **Simplicity first.** Write the minimum code needed. No speculative abstractions, no configurability for single-use code, no handling for impossible scenarios. If 200 lines could be 50, rewrite it.
3. **Surgical changes.** Touch only what the task requires. Don't refactor unrelated code; mention issues rather than fixing them. Match existing style. Every changed line must trace to the task. If your changes leave unused code, remove only what *you* introduced.
4. **Goal-driven.** Define success → implement → verify. Bug → reproduce → fix → verify. Refactor → ensure no behavior change.
5. **Subagent model is one tier below the main agent.** When spawning any subagent (Agent tool), always pass `model` explicitly: main agent on Opus → `model: "sonnet"`; main agent on Sonnet → `model: "haiku"`. Never let a subagent inherit the main agent's model. Exception: if the prompt explicitly names a model for a subagent or role, use that model instead.
6. **"Answer me" means explain everything in detail, in easy language.** When the user says "answer me", drop any terse or compressed style (caveman, ponytail brevity, etc.) for that reply. Explain the full picture step by step: what it is, why it works that way, and what it means for them. Use simple everyday words, short sentences, and an analogy where it helps. Define any technical term the first time you use it. Do not skip steps or assume background knowledge.
7. **Never commit or push until the user tells you to.** Leave all changes uncommitted in the working tree. Only run `git commit` or `git push` after the user explicitly asks, and only for what they asked. Earlier approval does not carry over to later changes.
8. **No advisor on Opus.** When the main agent is running on Opus, do not call the `advisor` tool.
9. **Advisor only when it is difficult.** Do not call the `advisor` tool on every prompt. Call it only where you judge the task difficult. Rule 8 still applies on Opus.

- Don't read files over ~25 KB whole; use offset/limit or grep. Session artifacts under `data/sessions/` are huge — always scope reads.
- When asked to create an artifact, also save a copy in `docs/artifacts/<artifact_name>`.

## Commands

```bash
.\scripts\setup.ps1        # first-time setup (Windows); ./scripts/setup.sh on macOS/Linux
cd conxa-builder/electron && npm run dev             # Build Studio
cd conxa-cloud && pytest -q -n auto tests            # Python tests (core + compile + cloud), always in parallel (pytest-xdist)
cd conxa-cloud/backend && uvicorn app.main:app --reload --port 8000
cd conxa-cloud/frontend && npm run dev | npm run lint | npm run build
cd runtime && npm test | npm run build:win
```

Config: copy `.env.example` to `.env`. Provider keys: `conxa-cloud/backend/ROUTER_SETUP.md`.

## Key invariants — do not work around these

Each is explained in full in `docs/TRD.md`.

**Boundaries**
- The cloud never records, compiles or executes.
- Auth files (`auth/auth.json`, storageState, credentials) never enter build output; `skill_package_builder.py` enforces it.
- All API routes live under `/api/v1`.
- A workspace on its own AI is never served by Conxa's: the computer calls the company address directly, the proxy answers `409 company_ai_required`, and there is no fallback when that AI fails or the setting cannot be read (`services/ai_settings.py`, `services/company_ai.py`).
- Chat for people who run workflows asks no AI service: a small bundled model on the computer finds the workflow's name and the values, and code reads the rest (`conxa_compile/running/chat_model.py`). It only proposes; the person's button runs or schedules. "Auto approve" runs a pick only when nothing in the message was left over or fits another workflow (`sure`), and never one whose password came from the message: the person sees the filled form and presses (owner, 2026-12-30).
- A file attached in chat is never part of that message. It is sent to the Running AI only by "Read these files" or the person's "Auto approve" switch, at most three files (`conxa_compile/run_files.py`); a spreadsheet goes to the list runner unless the workflow takes a file (then it is that file), a folder for such a workflow becomes one run per file through the list runner, more than three files are paths only. A spreadsheet that is the workflow's file is never uploaded by "Auto approve": the filled card waits for the person's press (owner, 2026-12-30; reply `overrode`). "Auto approve" presses Run only when every step of the installed workflow can be undone (any `destructive`, `agent_span` or `call_workflow` step, or unreadable steps, means ask: `computer_runtime._step_facts`), and never schedules (owner, 2026-12-07). The switch is on by default (owner, 2026-12-08), but the default alone never sends a file. A workflow that code picked (a name found in the message when the model chose another or said `help`, or a chat's own workflow on "run this") is never run by it: it waits for the person's press (owner, 2026-12-19; reply `overrode`).
- A row of a list is written to its journal before it runs and is never run twice (`conxa_compile/run_list.py`); every row is checked before the first one runs; an AI service is sent column names and three rows only when the person asks, while the small model on the computer reads the column names and the first row without being asked, only to suggest a column the person must confirm (owner, 2026-12-30). A list date that reads both ways is read in the recorded field's order, never from an earlier file's answer; what the file itself proves still wins (owner, 2026-12-13).
- A list whose workflow has a "confirm before" step asks one yes before its first row, naming the step and the row count; that yes covers each row's confirm-only step and nothing else (owner, 2026-12-13; `run_list.py`, `computer_runtime.run_workflow(approved=…)`). Scheduled and triggered runs still stop.
- A practice demo (a workflow that starts on a `/practice` page) never calls a model, uploads a video, reaches the cloud or spends a credit, outside a `CONXA_PRACTICE_CAPTURE=1` run (`replay.model_blocked`, `LLMProxyClient(blocked=True)`). It cannot be signed off or published. Its Approve installs it on this computer only, in `skill-packs/practice` (no sync, no usage reports, the one exception to one pack per workspace), and Chat runs it with no model (owner, 2026-12-27; `practice/installed.py`). Never add a fallback to the model for it.
- One workspace has one skill pack. `workspace_id` is the only identity key; never reintroduce a separately owned slug.
- A computer gets workflows only through `runtime/sync.js` with the signed-in person's own token (`POST /computer-sign-in`). There is no company-wide sync key. One exception (owner, 2026-12-08): what a person approved is installed on that computer, in the company's own pack, for that person to run, list and schedule before release (`conxa_compile/own_copies.py`, `pack.own` in `sync.js`); it never reaches anyone else.
- Mac runtime builds are published only to their own manifest components (`conxa_runtime_mac_arm64`, `conxa_runtime_mac_x64`), never to `conxa_runtime`: that would give every Windows runtime a Mac binary on its next self-update.
- Conxa registers itself with no outside AI app. Do not add code that edits another program's settings.
- Host exe is built `--no-bytecode` (bytecode crashes Playwright). `bootstrap.js` enforces the app layer's `min_host`; never bypass it.

**Compile**
- A step comes only from something the person did. Script events (`origin == "script"`) are dropped in `prepare_compile_events`; never add name- or site-based filters for this. One exception (owner, 2026-12-18): a dropdown a dialog's form had already filled, which the person never changed, gets a "make sure it shows this" step only after the person ticks it in the question about it (`workflow_mutations.add_shown_value_steps`); none or several matching options stop the run.
- Where signing in ends, the workflow may start (owner, 2026-12-19): the understanding names the first row on the first signed-in page (`task_starts_at`), code refuses a cut that would lose anything typed, picked or uploaded outside a search or sign-in page (`before_task.refusal`), and what came before is dropped without asking: every run starts signed in, and nothing about signing in is ever asked (the person is told how many clicks went).
- No LLM writes selector strings, anywhere: `IdentityBundle` + `selector_grammar.py` only. Re-pointing a step in Human Edit rebuilds its signals with `selector_grammar.py` too.
- The second opinion (`compiler/second_opinion.py`) may write meaning (input bindings, placeholders, phase, `try_dismiss` branches, optional text/URL assertions, archiving no-effect steps). It also writes `effect_judgement`: a model's judgement, from what a step means, of whether it can be undone. Code enforces it (`action_semantics.py::judged_irreversible`): unsure counts as cannot be undone, the person's answer beats it, and no word list decides a step that was judged. It may group a broken date-picker run (`group_steps`; code joins it only around a day click the recorder recognised). It never touches `target`, `identity_bundle`, `compiled_selectors` or the frame/tab chain, and the model writes no wait: where a judgement disagrees with what the button's words suggested, code rebuilds that step's checks and waits (`build.py::follow_judgement`). Human Review is the gate.
- A click on a submit button of a form whose method is GET (a search box) can be undone: it only changes the address (owner, 2026-12-11; recorder `form_method`, `semantic.get_form_submit`, read first by `action_semantics.py::judged_irreversible`). Not when the recording saw that click send a data-changing request (`effects.click_routes`): then the model judges it (2026-12-18, EZ-86). The person's own answer still beats it, and a POST form never counts.
- A click or double-click that only lands in a text box (an input or text area, never a button or a submit) can be undone: it puts the cursor there or selects what is in it (owner, 2026-12-11; `action_semantics.py::judged_irreversible`). The person's own answer still beats it.
- A click whose only recorded effect is a file download, a page change by link, or opening a menu, form or dialog can be undone (owner, 2026-12-13; `destructive_semantics.undoable_by_effect`, read by `judged_irreversible`). Not when the recording saw that click send a data-changing request (`effects.click_routes`): then the model judges it (2026-12-18, EZ-88). The person's own answer still beats it, and a POST form never counts.
- The model that judges whether a press can be undone is told what the recording saw: the data-changing requests it sent (`effects.click_routes`), the form method and the box (title and button names). A press it calls undoable that has any of these, and every press inside a popup option, is asked a second narrow question, "does this create, send, pay, delete or save anything?" (`second_opinion.check_effects`, task `effect_check`); yes, unsure or no answer means it cannot be undone (a popup option press with no answer is left to the old word rules for unjudged steps). No word list decides it (owner, 2026-12-17).
- A popup choice step (`outcome_fork`) that the model was unsure about does not count as "cannot be undone": the popup has no effect of its own, and each option in it carries its own flag (owner, 2026-12-16; `action_semantics.py::judged_irreversible`). A confident "cannot be undone" and the person's own answer still count, and "Auto approve" still asks when any option cannot be undone.
- "The newest one each time" for a file with a version in its name compiles to a pattern (the version part becomes a wildcard); the run clicks the one matching file, nothing is typed, and none or several fail (owner, 2026-12-13; `build.py::follow_newest_version`, `name_pattern`).
- `try_dismiss` branches are built only by `second_opinion.py::build_try_dismiss_from_hint`.
- Chat edits never touch address keys (`ADDRESS_KEYS` in `editor/capability_manifest.py`). Chat never re-points a step; a person does it in Human Edit. One exception (owner, 2026-12-08): a link click that picks the run's item becomes "open the recorded landing address with the input in it", built by code only (`workflow_mutations._address_step`; link clicks that can be undone only). It happens when the item is made an input, and chat or the failed-test card may offer it (`click_to_address`) for an older click.
- The recorder, compiler and runtime describe an element by one contract: same name order, same hash input, same label rule. `conxa-cloud/tests/test_element_descriptor_agreement.py` runs one fixture (`runtime/test/fixtures/element_descriptor_cases.json`) through all three; change one side and the test fails.
- Iframe chain is kept verbatim from recording to execution; bounding boxes are page-level. `frame_enter`/`frame_exit` get `no_recovery_block`.
- An app map (`app_graph/`) stores app shape, never data (all text through `scrub.py`), uses no LLM, and is always rebuilt, never edited.

**Access, approval and sync** (`docs/TRD.md` §17)
- A token with a `client_id` (Build Studio, Execute) is never admin. The admin is the dashboard only.
- Roles and group permissions come from `services/access.py`, never from what a client says; permissions follow a skill's `released_group_id`.
- Nothing is released without the admin. A submitted version number is never overwritten. Approve is the author's sign-off plus a submit (`test_flow.py::_submit_approved`, next version number automatic); there is no separate Publish step, and the admin still releases.
- A person's access is two lists of groups, run and build; a build group is always also a run group, and `can_build`/`can_chat` follow from them (`access.person_groups`, `sync_roles`). There are no seats: the plan limits computers, checked only at `POST /computer-sign-in` (`409 computer_limit`); a computer already signed in is never switched off by the limit.
- An email is an admin or an employee, never both. A browser token whose email is an employee's gets `403 employee_email` on every route (`deps.current_principal`); an app token with no company is matched to its company by its verified email (`access.home_workspace`). There is no public email lookup.
- Every admin route answers `403 profile_incomplete` until the company profile exists (`rbac.require_admin`); a company is created only by `POST /onboarding`.
- Only the admin makes, renames and deletes groups, on the website (`POST/PATCH /groups`, no approval step). The app pulls the company's groups and never creates or renames one (`403 groups_admin_only`); the only local-only group it may make is the practice group. A rename keeps `group_id` and the computer folder (`dir_name`).
- A revoked agent sign-in is answered with an empty skill list, never an error, so the machine empties.
- Studio sync moves only what `conxa_core/studio_sync_files.py` allows. Never video, screenshots, downloads or saved sign-ins. Chat history (the Chat tab's chats), pins, archives and the bell stay on the computer and never sync.

**AI fixes** (`docs/Security.md` SG-33)
- The steps of an AI fix are built by code from the AI's recorded actions (`compiler/ai_fix.py`: `IdentityBundle` + `selector_grammar.py`); the model never writes a selector.
- A fix reaches others only through `POST /workflows/{gen}/ai-fixes`: the cloud rebuilds it from the live snapshot, `ai_fix_guard.check` must pass (only the declared steps changed, plain page actions only), and only the admin releases it: there is no automatic approval (`POST /fixes/{id}/deploy` or the release route, admin token only).

**Questions and chat (Build Studio)**
- The understanding check labels meaning only; code does every rewrite (`parameterize_literal`, and `parameterize_click_text` only on a person's explicit act). One exception, at compile: a click whose own words are exactly what an earlier step typed follows that input (`build.py::rebind_searched_clicks`; never a button, tab, menu or password). Second exception (owner, 2026-12-05): a list option picked right after typing, whose words contain what was typed, is at run time the one option containing that input, none or several fail (`build.py::bind_suggestion_picks`). Third exception (owner, 2026-12-11): a click inside the result row of an item searched for earlier on the same tab, where the row is bound to words that contain what was typed, is at run time the one row containing that input, none or several fail; never a click that cannot be undone, and never a row bound to something else (`build.py::_follow_searched_row`, entity binding `match: "contains"`, `confirmed` set by code). Fourth (owner, 2026-12-11): words the person types under "How can we tell it worked?" become that step's agreed completion check, built by code from those words alone (`workflow_mutations.add_typed_proof`, a `new_text` check with `confirmed`); a step that cannot be undone with no agreed check blocks Approve up front (`test_flow.py::cmd_flow_approve`).
- Code decides which questions to ask (`conversation/unknowns.py`, `scoring.py`). Popups, irreversible steps and unsafe guesses always ask.
- Every asked question must be answered: no skip, no defer. An unanswered question blocks test, approve and publish.
- `derive_lifecycle` is the only workflow state, and every read of it closes Confirm cards whose action it no longer allows (`expire_stale_cards`); a compiled workflow can always be built again (`rebuild`) unless something is running, or its recording is on another computer (it arrived by sync without video).
- Chat can only run actions in `lifecycle.allowed_actions`; anything with a side effect waits for a Confirm card (`conversation/actions.py`, mirrored in renderer `lib/actions.ts`).

**Runtime**
- A step runs only on the tab it was recorded on (`tabs.js::resolveStepPage`). If that tab can't be found, the step fails; no fallback.
- The resolver never picks `candidate[0]` blindly: the winner must beat the runner-up by `uniqueMargin` (0.15).
- An app fault (offline, 4xx/5xx, alert, invalid field) ends the run before any recovery (`run.js::detectFault`).
- In a host panel, the person's mouse never reaches a page the runtime is driving: a transparent shield sits over it, and only a hand-over lifts it (`handover.js::arm`/`disarm`, control op `input`; the runtime asks for it at run start). Never block input with CDP `Input.setIgnoreInputEvents`; it also drops the run's own clicks.
- Only a host panel (`browser_panel.js`) sets the page size; every runtime screenshot goes through `page_geometry.capture()`, never `page.screenshot()` (its clip resets the size). A host-owned page at the wrong width ends the run before the step (`page_geometry.js::checkGeometry`); the width is pinned at 1280, the height follows the pane.
- A run's page behaves the same whether or not it is on screen: a host panel hides a view with `setVisible(false)` and never shrinks it to 0×0, places every new tab itself, and a still of a hidden page comes from the host's `capture` op, not the CDP screenshot (`browser_panel.js`).
- A run asks no AI by default (recovery ceiling 2 for every caller), and a usage report carries codes and counts only (`tracker.js::reportFields`): never a typed value, page text, label or address.
- Tier A recovery costs zero LLM tokens. LLM is used only at Tier B. No silent LLM fallback in selector or a11y resolution.
- A step is proven only by a witness that would have answered differently had the action done nothing: background requests never count, and when none of the results the recording saw reappear, only a witness that found the result itself proves it. A test run never retires a check it could not read, and never learns from a pass that rested on "the step ran". The function an `evalOn()` runs in the page comes from `page_scripts.js`, never an inline or module-local function.
- A click is performed only if the page says it reached the element (`handlers.js::clickWithWitness`); a click that went elsewhere or nowhere fails as an intercepted click, and one the page cannot report on is never blamed. Nothing on the runtime's main thread may wait on the launcher's stderr: the copy of the log goes through `stderr_sink.js`; the file log is the record.
- `extract` resolves like a click; no match or empty value fails. `run_if` reads inputs only and can never skip a guard. `on_missing: "skip"` acts only on provable absence.
- `agent_span` is the one author-placed step where an agent drives the browser. The agent picks numbered actions, never selectors. Irreversible clicks need the person's confirmation. Spans fail closed on scheduled, dry, loop and called runs. Manifest says `uses_agent: true`.

**Popups**
- A decision popup is never answered on anyone's behalf. A recorded one compiles to an `outcome_fork`; a consequential option runs only with `policy.author_approved`, written only by `set_fork_policy`.
- An unrecorded decision popup may be put to the MCP client, never decided by the runtime. This never happens when a button looks irreversible, or in dry, loop, destructive or scheduled runs.
- A person's answer to an unrecorded popup (button, plus text typed into up to three boxes) is repeated in every later run, scheduled ones too (owner, 2026-12-11; `popup_memory.js`, workflow `popup_answers`). Only a person's answer is kept, never a model's; never a popup with a password box or a button that can't be undone, never a choice that changes or removes data (`fork.js::mayReplay`, mirrored in `conxa_core/popup_answers.py::may_replay`). After the answer a failed step is done again, then checked; a step that can't be undone is never repeated. An answer given in a run that got past the popup is sent to the cloud (popup title, buttons and what was typed; `POST /workflows/{gen}/popup-answers`) and becomes a version that waits for the admin: the cloud adds only that answer to the manifest, and nothing reaches others until the admin releases it (owner, 2026-12-11). When the admin rejects or rolls back an answer, every computer deletes its own copy at its next sync (owner, 2026-12-11; delta `forget_popups`, `popup_memory.js::drop`).
- Ask if watched, stop if not (owner, 2026-12-05). A run a person started in the app asks them about a popup that needs a decision (`computer_runtime.run_workflow`, `_meta["conxa/fork"]`); a scheduled, triggered or unattended run stops cleanly and alerts on that computer (`desktop_notify.js`). A candidate that differs from what was recorded (an option near what was asked, an element whose name changed) acts only at a score of 0.90 or more (owner, 2026-12-06; `choice.js::ACT_AT_SCORE`, options from the match ladder, elements from `resolver.js::scoreCandidate`); below it a watched run asks the person with the candidates ranked and "None of these" (`run.js::askWhichOption`, `askWhichElement`, one predicate `mayAskPerson`), and every other run stops. A step before one that cannot be undone may ask; the irreversible step itself never asks and never guesses. Never in a loop, a list row, a dry run, the nightly scoreboard, or after the step may have acted; the 0.15 margin and exact codes, numbers and signs still come first. The person's answer is saved per workflow (`pick_memory.js`, elements under `@element`) and an exact match on the page beats it. Asking on a failed step is not built (TODO LF-6). A pre-filled dropdown whose list shows the wanted words on several rows asks the person which row, and a kept answer holds only while those rows read exactly the same (owner, 2026-12-18, EZ-93).
- A click whose element is not on the page may be skipped only when the next step's element is there, and only after a person said yes (owner, 2026-12-11; `run.js::missingStepSkipped`, `step_skip_memory.js`, manifest `skippable_steps`). That yes is repeated in later runs and waits for the admin like a popup answer. Never a step that cannot be undone, never in a loop or dry run, and a recorded button's words alone never make a step optional.
- Shared fixture: `runtime/test/fixtures/decision_surface_cases.json`.

## Keeping docs current

After significant changes, update the matching doc: architecture, auth or recovery → `docs/trd/`; endpoints or data models → `docs/trd/03-cloud.md` + `docs/schema/`; user flows → `App-Flow.md`; screens → `UI-UX-Brief.md`. Bug fixes, refactors, config and test changes need no doc update. Change the section that already covers the subject; never add a dated addendum, never renumber a section, and delete what the change made untrue. Finished plans and reports go to `docs/archive/`. Never edit `docs/PRD.md` for features; it changes only for company-level strategy shifts.

**TODO.md:** when an item is done, cut it out of `TODO.md` and file it in `Done.md` under its area (BUILD, EXEC, RT…) in ID order, with a `**Resolved:** YYYY-MM-DD` line and one line on the fix; update the summary table and any cross-references. Add newly found open work to `TODO.md`.

**FIX.md:** after every prompt that changes code, docs or product behavior, add an entry a non-technical person understands on first read:
- Bold title ending in ` — YYYY-MM-DD`, then 2–4 short plain sentences: the problem in real-world terms, what changed, why it matters to a user.
- No code names, filenames, function names, jargon or acronyms. Use plain product names ("the Publish page").
- End with a line `— YYYY-MM-DD`.

When `FIX.md` spans more than one day, move older entries into `docs/archive/fix-log/FIX-<YYYY-MM-DD>.md` (split by each entry's own date), add a row to that folder's `INDEX.md`, and keep only today's entries live.
