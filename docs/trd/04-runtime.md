# 4. Runtime

## 4.1 Process Model

Two layers: a large, rarely-updated host binary and a small, frequently-updated app layer.

```
The Conxa app's Python backend, or the scheduler daemon
        │  MCP stdio
        ▼
conxa-runtime.exe   host layer: Node + npm deps + bootstrap.js (~85 MB, rare releases)
        │  loads from disk
        ▼
~/.conxa/conxa-app/current/server.js   app layer: obfuscated JS (~60 KB zip, every release)
        ├── run.js, handlers.js, resolution.js, browser.js, page_scripts.js, sync.js, tracker.js, …
        ├── recovery/, popups/, proof/, page/, runs/, sign_in/, schedule/, packs/
        └── @modelcontextprotocol/sdk etc. via global.__hostRequire (bundled in host)
```

**Bootstrap** (`runtime/host/bootstrap.js`):

1. `env.js` normalizes install, data, app, API, and update-channel paths for every later module.
2. `resume` / `login-done` / `sync` / `schedule` / `runner` subcommands dispatch here (§4.8, §5.3.5, §5.6, §12.4).
3. Normal launch: fetch and verify the signed manifest, optionally activate a newer app layer (§5.7), then `version_manager.resolveCurrent()` → check `version.json.min_host` (pure gate: `host/min_host_gate.js`) → `require` `server.js`. On failure, `version_manager.rollback()` flips `current` to the retained previous version and retries (no re-download).

The `sync` subcommand (the app runs it to download workflows) (`host/cli_sync.js`) enforces the same `min_host` gate before loading the app layer's `sync.js`; an incompatible app layer is skipped and the first launch self-updates the host.

**Source vs deployed layout.** In the repo, host modules live in `runtime/host/` and app modules in `runtime/app/`. `runtime/host-manifest.json` is the authoritative frozen list (verified in CI by `check_host_manifest.js`: every file reachable from `bootstrap.js` must be listed). Edits to listed files ship only with a `host-v*` release. The zip keeps the folders of `runtime/app/` in `conxa-app/<version>/`, except those joined into their entry file (below).

**How `runtime/app/` is organised.** Six subjects have an entry file with a folder of parts behind it: `server.js` + `server/` (tools, start-up, and one call from request to answer in `server/execute/`), `run.js` + `run/` (a plan of steps; one step runs through the ordered stages listed in `run/step/`), `handlers.js` + `handlers/` (what each step type does, registered on the one table in `handlers/table.js`), `resolution.js` + `resolution/` (finding the element), `browser.js` + `browser/` (contexts and sign-in), `page_scripts.js` + `page_scripts/` (functions that run in the page). Code outside a folder requires the entry file, never a part. The other modules are grouped by subject: `recovery/`, `popups/`, `proof/`, `page/`, `runs/`, `sign_in/`, `schedule/`, `packs/`. What stays at the root: files the host loads or also ships by name (`server.js`, `sync.js`, `scheduler_cli.js`, `env.js`, `host_bridge.js`, …) and small helpers used everywhere.

**Shipping joins the parts.** Protection costs about 4 ms of start-up for every file, whatever its size. So `runtime/pack_app_layer.js` joins each entry file with its folder before obfuscation, in the release workflow and in `scripts/build-app-local.ps1` alike. It stops the build if outside code requires a part directly or a part requires its own entry file.

**Files that are not JavaScript** ship only when `runtime/app-layer-files.json` names them under `assets` (today the tray script). They are copied as they are and listed in `version.json` with their hash like every other file.

**Obfuscation, not bytecode.** App-layer files are obfuscated JS (`runtime/app-layer-files.json` lists them by profile: self-defending with an rc4 string array by default, lighter for `auth_manager.js` and `page_scripts.js`). `@yao-pkg/pkg`'s embedded Node differs from official Node builds, and `bytenode` bytecode segfaults silently on it (0xC0000005). The host exe is built `--no-bytecode` for the same reason (Playwright's selector engine).

**`page_scripts.js` (with `page_scripts/`) is the only place for browser-context functions.** It's obfuscated with mangled identifiers only (no self-defending/string-array), because Playwright serializes functions passed to `page.evaluate()`/`locator.evaluate()` via `toString()` and re-parses them in the page, where the obfuscator's module-scope decoder doesn't exist. `run.js`, `server.js`, `resolve_adapter.js`, and `drift.js` call into it. Never pass an inline arrow to `evaluate()` elsewhere in the app layer: it throws `ReferenceError` in production.

**The stderr copy of the log never blocks.** `server.js::log()` writes every line to the file log (the record) and a copy to stderr for whoever launched the runtime (the app reads step progress from it). A launcher that does not read stderr fills the pipe, and on Windows a write to a full pipe blocks the whole thread: timers, the run deadline and the run itself stop for good. So nothing on the main thread writes to stderr: `stderr_sink.js` owns the write on a worker thread behind a 256 KB byte budget and drops lines past it. At exit the worker gets 200 ms to drain; a still-stuck pipe ends the process rather than hanging `process.exit()`. The app names a failed step from the result's step key and index, never from these lines, so a lost line costs only a progress row.

## 4.2 MCP Tools

The fixed tools are declared in `tool_defs.js::CORE_TOOL_DEFS`. `server.js::_toolDefinitions()` adds one tool per installed skill, `skill_{workspace}_{slug}` (dashes become underscores; built by `_skillToolDefinitions()`), which calls `execute_skill` with `watch: true`.

| Tool | Description |
|---|---|
| `list_skills` | Installed skills, optionally filtered by `workspace_id`. Syncs first (4 s limit, skipped if synced in the last 5 minutes) and rescans the index |
| `get_skill_inputs` | Input schema for a skill |
| `execute_skill` | Run one skill (options below) |
| `execute_sequence` | Run an ordered list of skills in one browser session |
| `get_execution_status` | No args: `{active_runs, awaiting_auth, recent}` (running runs; runs detached waiting for sign-in, each app `waiting`/`signed_in`/`closed`/`failed`; last 10 outcomes). With `run_id`: that run's `state` (`running`/`awaiting_auth`/`completed`/`failed`/`cancelled`/`paused`/`unknown`), its `summary` once finished, and `pause` or `sign_in` when it is waiting on one. `wait_seconds` (max 300) holds the answer until the run ends or the time is up. A running run carries `progress` ("step N of M", 1-based; `step` stays 0-based) and `waiting_for_host` (§4.6) |
| `cancel_execution` | Cancel a run; `run_id` is required when more than one is active. Also discards a paused run by its `run_id` |
| `authenticate` | Open sign-in for every app in a skill's group and wait, bounded, until done. Args: `skill` or `workspace_id`, `app_id`, `force`, `wait_seconds` (default 45, max 600). Returns `{status: signed_in\|waiting\|failed, apps?, message?, next}`. Calling again re-waits on the open window. Parks the warm session for the next `execute_skill` (§4.6) |
| `check_sign_ins` | Report sign-in state per app (`skill` or `workspace_id`, `app_id`, `live`) |
| `get_runtime_status` | Diagnostics: runtime and staged versions, Chromium revision, platform, install id, data folder, recovery ceiling, agent recovery on or off, skill packs. `staged_runtime_version` is non-null when a host update is active on disk but this process is the old exe |
| `create_schedule` / `list_schedules` / `delete_schedule` / `update_schedule` / `run_schedule_now` | Local cron schedules (§4.8). `update_schedule` turns one on or off. `list_schedules` never returns input values |

While the cloud refuses a workspace's sync or tracking token (401/403, `access_refused.js`), `list_skills` carries a plain `notice` and every run answer one extra sentence. Every execute call records its outcome (`server.js::_handleTool`, `run_registry.recordCallResult`), whatever path it ended on.

**Execute-skill options.** Public: `skill`, `workspace_id`, `inputs`, `watch` (default true), `wait_for_auth` (default true), and:

- `dry_run: true`: every step runs except `destructive === true` or `consequence_unknown` ones, which are resolved (proving the target exists) but not dispatched (§10.6).
- `review_results: {"<step_index>": {"choice": id}}`: resume payload for a popup-decision pause (§12.4a).
- `span_actions: {"<step_index>": {kind, ...}}`: the agent's next action for an `agent_span` (§12.7).
- `resume_from` alone resumes a hand-over pause; a hand-over can also resume outside MCP (§12.4).
- `step_overrides`: agent-supplied step fixes, the closing edge of Tier B recovery (§11.1). Accepted only when the pack's effective recovery ceiling is 3 or more.

Arguments starting with `_` are how the app and scheduler steer a run, not part of the public contract: `_trigger` (`scheduled`, `manual`, `list`, otherwise `chat`), `_bucket` (which saved sign-in, §5.3), `_pause_before_irreversible`, `_guard_release`, `_guard_skip`, `_stop_before_step`, `_handoff_park`, `_steps_sha`, `_sign_in_here`, `_run_id`, `answer_popups`.

**Checks before a run.** `execute_skill` waits for startup sync, then refuses when: the update gate is armed, the run cap is full, the plan has ended, the on-disk files fail the integrity check (a background sync is started), the workflow changed since it was checked (`_steps_sha`, the SHA-256 of `execution.json`), the host is older than `required_runtime`, a `required_capabilities` entry is missing, or a required input is missing or does not match its pattern. A run that may need a person (a hand-over, or `on_missing: "ask"`) is forced to `watch: true`.

**One record per call.** A compiled workflow always works on one record. Lists are run by code in the Conxa app, one `execute_skill` call per row (§14.13); the runtime never receives the list file, its path or its contents. The one exception is a workflow's own `file_path` input for an upload step. `tool_defs.js::SERVER_INSTRUCTIONS` and the tool descriptions say the same to any MCP caller; nothing on the execution path enforces it.

**Update gate** (`app/update_gate.js`): while `staged_runtime_version` is set, new `execute_skill`/`execute_sequence` calls are refused with "Quit and reopen <host> to finish". Scheduled runs are exempt; the gate releases itself after 3 launches that never picked up the update, or when the data folder cannot be written; `CONXA_SKIP_UPDATE_GATE=1` disables it.

**When sync runs.** At startup (§4.4), on `list_skills`, and when the integrity gate finds a real on-disk checksum mismatch. There is no tool that only refreshes skills. Before failing that gate, `ensureSkillIntegrity` re-reads the skill's `manifest.json` once, so a long-lived process does not fail after a restage on stale in-memory checksums.

## 4.3 No outside-agent registration

The engine registers itself with no AI app. Only the Conxa app and the scheduler daemon (§4.8) start it and talk to it over stdio.

## 4.4 Startup Sequence

```mermaid
sequenceDiagram
    participant CD as MCP client
    participant RT as bootstrap.js (host)
    participant App as conxa-app/server.js
    participant Cloud as Conxa Cloud

    CD->>RT: spawn conxa-runtime/current/conxa-runtime.exe (stdio)
    RT->>RT: env.apply()
    RT->>Cloud: GET /api/v1/manifest.json (every launch; Ed25519-verified)
    Cloud-->>RT: {conxa_runtime, conxa_app, skill_packs, minimum_versions, signature}
    RT->>RT: checkForUpdates(["conxa_app"]) → download, verify SHA-256, extract, activate()
    Note over RT: server.js not yet required, so the new app layer is live this launch
    RT->>RT: resolveCurrent(conxa-app) → min_host check
    RT->>App: require current/server.js (or rollback)
    App->>App: load skill index from cache
    App->>CD: MCP connect
    par startup sync
        App->>Cloud: checkForUpdates(["conxa_runtime"]) on the cached manifest → download, --selfcheck, activate() (next cold start)
    and
        App->>Cloud: GET …/skill-packs/delta?since={per-skill versions} (skipped if synced <5 min ago)
        App->>App: per changed skill: parallel downloads → <skill>/<version>/ → activate()
    and
        App->>App: re-encrypt plaintext session files (best effort)
    and
        App->>Cloud: retry telemetry events spilled to disk
    end
    App->>App: arm the update gate, reload skill index
    App->>CD: sendToolListChanged()
    App->>Cloud: POST /api/v1/telemetry/runtime-start (fire-and-forget)
```

- **Execution gate:** `execute_skill` awaits startup sync (skill packs + host manifest check). Typically under 1 s. Failures fall through to cached data; a bad manifest signature is treated like a network failure (last verified cached manifest, or skip on first run).
- **Pre-load app update budget:** 3 s manifest timeout, 2 retries × 5 s for the zip. Any failure is swallowed and bootstrap loads whatever `current` points at.

## 4.5 On-Disk Layout

Every updateable component (host exe, app layer, each skill) is a **versioned directory** with a `current` directory junction (`version_manager.js`). Default retention: current + 2 previous, so rollback needs no download. Junctions, not pointer files, because the app, the Startup entry and the scheduler store a literal path to the exe, and junctions need neither admin rights nor Developer Mode.

```
~/.conxa/                              CONXA_DIR (dev: ~/.conxa-dev)
├── conxa-runtime/{vX.Y.Z}/, current   conxa-runtime.exe, keytar.node, version.json
├── conxa-app/{vX.Y.Z}/, current       app modules + version.json
├── manifest.json                      last verified signed manifest
├── chromium/                          Playwright browser (unversioned)
├── artifacts/                         recovery pictures, stored by content hash (§11.5)
├── login-done/{key}.cmd               "I have signed in" drops
├── logs/recovery.log                  local-only run record, rotated at 10 MB, 3 older files kept
└── skill-packs/{company}/
    ├── pack.json                      sync_endpoint, tracking, plan, groups[], skill_groups (§5.3); no key
    └── {group_id|_default}/{skill_slug}/
        ├── {vX.Y.Z}/                  execution.json, recovery.json, inputs.json,
        │                              manifest.json (carries group_id), validation.json, version.json
        └── current

<CONXA_DATA_DIR>/                      Windows: %APPDATA%/Conxa. Elsewhere: same as CONXA_DIR
├── cache/sessions/{co}__{chat|builder}_state.json       AES-256-GCM storageState (§5.3)
├── cache/sessions/{co}__{chat|builder}_raw_state.json   plaintext fallback
├── cache/manifests.json               skill index cache
├── identity/                          install id, per-company sign-in token
├── policy/{co}.json                   cached signed policy
├── picks/, popups/, skips/, learned/  a person's kept answers, per workflow
├── runs/{run_id}/                     downloads and failure evidence, swept after CONXA_RUN_RETENTION_DAYS (7)
├── locks/                             host locks and run slots (§4.6)
├── resume/{run_id}.cmd                hand-over resume drops (§12.4)
├── logs/runtime.log                   JSONL, rotated at 10 MB; also telemetry-spill.jsonl
└── scheduler/                         §4.8
```

Every `recovery.log` line carries `run_id` or a step key; it holds resolver scores and the full proof verdict, and the cloud tracker never reads it. There is one saved sign-in file per company and bucket (chat or builder, `session_bucket.js`), holding all its apps' cookies. The Conxa app keeps the last screenshot of each of the last 50 runs in its own data folder (`run-pictures/`); it never syncs.

## 4.6 Concurrency

By default the computer runs **one workflow at a time**.

- **Run queue** (`run_slot.js`): one queue for every run on this computer, across the app's engine and the scheduler's. A run takes one of `CONXA_MAX_CONCURRENT_RUNS` slots (default 1), kept as heartbeat lock files `locks/run-slot-{i}.lock`. When all are taken it waits its turn (phase `waiting_for_turn`); the wait counts against its deadline (`CONXA_EXECUTION_DEADLINE_MS`, default 210 s; the app sets 30 minutes). The slot is released together with the host lock; a resumed hand-over takes it again. A disk error lets the run go ahead.
- **Admission** (`run_registry.js`): runs tracked by `runId`, admitted up to `CONXA_MAX_CONCURRENT_RUNS` (default 5 here when unset; a memory-derived default is deferred as `RT-3-CAP-SIZING`). Past the cap, calls are refused with the in-flight runs named and a pointer to `get_execution_status`, never to `cancel_execution` (the caller didn't start those runs).
- **Low priority:** with `CONXA_LOW_PRIORITY=1` (set by the app and the scheduler) a run works below normal priority.
- **Browser sessions** (`browser_session.js`): every live Chromium, headless or visible, is a session in one registry, capped by the same variable (default 5). A session is a lease: busy for the whole run, 90 s idle timer starting on release. A concurrent call that finds a leased session gets its own; two runs never share a Playwright context. Key: workspace, group, sign-in bucket, headless (with its locale) or headed, the run id for a session in the app's panel, and the apps it was checked for. A parked session with the same key is reused and skips pre-flight (this is how `authenticate` and the following `execute_skill` share one Chromium). Visible runs aren't parked. When every slot is leased, an idle session of another key is evicted; if none, the call is refused ("All N browser sessions are currently in use…"). Liveness is `browser.isConnected()` (a closed context doesn't throw from `pages()`).
- **Recovery parks** (`recovery_park.js`) are keyed `${workspace_id}:${slug}`, so one run's park never discards a sibling's. A park holds its lease for `CONXA_RECOVERY_PARK_TTL_MS` (default 180 s). The app's engine process (`runtime_tool.py::_idle_timeout_s`) closes 2 minutes after its last call unless the answer shows a run waiting for a person: a hand-over keeps it for 30 minutes plus a minute; a question, guard, agent span or proof wait keeps it for `CONXA_RECOVERY_PARK_TTL_MS` plus a minute when the app's environment sets it, otherwise the 2 minutes.
- **A pause after a sign-in wait.** A run resumed after its sign-in can pause again (a confirm step, an agent span). The runtime records the pause in `run_registry`; `computer_runtime._outcome` asks the person if one is watching, otherwise calls `cancel_execution` with the run id, which discards the park and frees the run slot.
- **A paused run nobody can answer** (a list row, a schedule) is cancelled at once, so it never holds the computer's run slot.
- **A list run** started in the app is driven from the app's renderer (`renderer/src/lib/listRun.ts`), not from a page, so leaving the page does not stop it and a second list cannot start beside it.
- **Per-host platform serialization** (`host_lock.js`): runtime isolation doesn't protect the external platform from two runs changing the same data (lost updates, cancelled deploys, bot detection). A mutex keyed by hostname, from `manifest.target_url` plus every required app host of a group (a skill with no resolvable host takes no lock), is acquired for all hosts at once, in sorted order, before any browser work (including sign-in). A blocked run polls every 250 ms; the wait counts against its deadline, fails with a message naming the host and the blocking run, and shows as `waiting_for_host`. The lock is held through a park, except a hand-over's.
  - **Cross-process:** with `locksDir` (`<CONXA_DATA_DIR>/locks`), an in-process win must also win a heartbeat file lock (`file_lock.js`). A lock frees when its file disappears, its process dies, or its heartbeat is more than 15 s old. Filesystem errors fall back to in-process locking.
- **Everything else is per-run**: the step loop, tab registry, tracker, `runs/{runId}/` download folder and deadline and cancel flags all live in one `execute_skill` closure.
- **Retry budget is shared on purpose**: `retry_budget.js` keys by `${slug}:${stepIndex}` so the budget persists across MCP calls; concurrent runs of the same skill share it (see its `ponytail:` comment).
- **Limitation:** with more than one slot, concurrent `watch: true` runs each get a visible window and compete for focus (`bringToFront()`). In a host panel `host_browser.js` makes `bringToFront()` do nothing and the panel focuses a page only while Conxa is the window in use.

## 4.7 The host-browser seam

A run can borrow views from the Conxa app's browser panel instead of launching Chromium (`runtime/app/host_browser.js`, on when `CONXA_HOST_BROWSER_CDP` and `CONXA_HOST_CONTROL_URL` are set). Electron cannot create a new browser context or target over CDP, so there is one context, Electron's default session, and the panel creates every view. The panel is §4.7a.

## 4.7a The app's browser panel: tests, recording and sign-in

The app reuses the §4.7 seam. A headed test run, a recording and a sign-in all draw their browser inside the app window. Each panel run has a `kind` (`test` | `record` | `signin`); the renderer styles the pane by it.

- **App side:** `conxa-builder/electron/browser_panel.js` + `browser_control.js`. `main.js` picks a free loopback port, sets the `remote-debugging-port` / `remote-debugging-address=127.0.0.1` switches before `app.whenReady()`, starts the control server, and exports `CONXA_HOST_BROWSER_CDP` + `CONXA_HOST_CONTROL_URL` **before** spawning the Python backend, whose runtime child inherits them. A headless run, or an app without the panel, never sets them and launches Chromium.
- **Control ops:** `new_view`, `new_tab`, `adopt_view` (hands a parked test run to a recorder to re-record from a step), `close_view`, `run_end`, `close_run`, `scale`, `ensure_geometry`, `input`, `capture`, `targets`, `save_download`.
- **A finished run keeps its page** so the person can check the result. `run_end` only marks the run finished and lifts the shield; the view is destroyed when the person closes the panel or a newer run starts.
- **The shield.** A transparent view sits over a test run so the person's mouse never reaches a page the runtime is driving. Only a hand-over lifts it (`handover.js`, control op `input`); it is also lifted at `run_end`, on `adopt_view`, and on the person's own and sign-in tabs.
- **Recording and sign-in in the panel.** `SessionRegistry.create` decides once per session: embedded = `in_panel` and `settings.record_in_panel` (`SKILL_RECORD_IN_PANEL`, default on) and both host variables set. Otherwise the launched-window path runs.
  - **Page size.** A `record` run's page is 1280 CSS px wide: viewport `{width: 1280, height: 720, fit: "width"}`. The view is zoomed to fill the pane's width (`scale = rect.width / 1280`, above 1 allowed) and the page height is `rect.height / scale`, kept between `MIN_H` 480 and `MAX_H` 1440. Test runs scale the same way, with `webContents.setZoomFactor`, not a metrics override: Playwright's CDP input and a person's click in a cross-site frame are not mapped through an override's scale, and a device scale factor leaves the layout clipped. Zoom is re-applied whenever a page is ready and reset when a run closes; popups adopt the run's size. A viewport without `fit` is letterboxed (`min(w/1280, h/720, 1)`); a `signin` run fills the pane. The `scale` op returns `{scale, width, height}`; the video is `1280 × first-frame height` and `videos.json` carries `width`/`height` for compile.
  - **Who may change the page size.** Chromium holds one size per page and every client that writes it overwrites the others; Playwright's `page.screenshot()` resets it to the screen's scale. So: (1) only `browser_panel.js` sets or clears the size; (2) every runtime screenshot goes through `page_geometry.js::capture` (raw CDP, no clip); (3) the panel reads the real size back when a page is ready and, if it drifted, clears then sets (`_ensureGeometry`; control op `ensure_geometry`); (4) before each step a host-owned run calls `checkGeometry` (width 1280 give or take a pixel, height at least `MIN_H`, any pixel ratio), probes that a mouse move lands where aimed, asks the host to repair, and ends a run still at the wrong width as an app fault (`faultKind: "page_size"`, before any recovery). The app treats that as no test result (`_meta["conxa/couldnt_run"]`). A host too old to know `ensure_geometry` only produces a warning. A PDF tab is not checked (its viewer ignores zoom and has no element a step can act on). `conxa-cloud/tests/test_page_geometry_single_owner.py` fails if anything else writes the size or calls `.screenshot(` in `runtime/app`.
  - **A page behaves the same whether or not it is on screen.** Hiding is `setVisible(false)` and the view keeps its bounds, never 0×0 (a view born at 0×0 reads 0×0); a zero rect from the renderer hides views and leaves sizes alone. The panel places every new tab itself (`_addTab`), so a step that opens a tab reads a real size at once. `Page.captureScreenshot` never answers for an undrawn view, so `page_geometry.capture` gives its CDP screenshot 1.5 s on a host-owned page, then asks the host (`capture` op, `webContents.capturePage`); that still is the on-screen scale, so it is only a fallback. While the app window is minimized, fixed-size runs are held at width × last pane height by `Emulation.setDeviceMetricsOverride` (`setMinimized`), and the override is cleared on restore. Starting a test restores a minimized window without taking focus (`prepareTestRun`).
  - **Video.** `recorder/screencast_video.py::ScreencastVideo` streams `Page.startScreencast` JPEG frames from each page into Playwright's ffmpeg at a constant 25 fps and writes what compile reads (§6.4): `recording.webm` / `recording-<tab>.webm` + `videos.json`.
  - **Scripts and bindings per page, never context-wide,** because the one CDP context also holds the app's own window and other runs' views. The recorder asks the panel which targets belong to the run (control op `targets`) and adopts only those pages (`_adopt_run_page_sync`).
  - **Sign-in state** is seeded and captured through the run page's own CDP session (`host_view.py::seed_storage_state` / `capture_state`). Known limit: `localStorage` of an origin whose tab already closed keeps what the previous save held.
  - **Teardown** stops the videos, disconnects (on a CDP connection that only disconnects) and posts `close_run`. The panel closes a `record`/`signin` run whose last tab closed, which the recorder sees as "the browser closed". Downloads are claimed through `save_download`. Teardown runs after the recorder's shutdown drain, so the recording card releases the pane itself (`browserStore.releaseRun`).
  - **Where it is drawn.** The right-hand `BrowserPane`; `SignInPane` is only the dock for the separate window when there is no panel. A caller with nowhere to draw (a dialog, since a native view is hidden while a dialog is open) passes `in_panel: false` and uses a separate window.
- **What a recorder, compiler and runtime agree on** (all also apply outside the panel):
  - **Section heading.** The recorder keeps the text of the last heading before the element (`bridge.js::sectionHeading`, never one holding an email); the runtime computes the same and `resolver.scoreCandidate` charges it (0.15) only when both sides have one. It is not part of the stable hash.
  - **Exact beats contained.** The same name or text scores full; contained-in scores `CONTAINED_CREDIT` (0.4), under the 0.5 confidence threshold, so a longer look-alike is never acted on by text alone. A number is never cut in two, and a rename heal never crosses a different number. A name that differs from the recorded one acts only at `ACT_AT_SCORE` with the name counted (`resolution.js::nameDoubt`), so in practice the person chooses (§14.11). Text checks count what visible text boxes hold; password, hidden and file inputs are never read.
  - **Frames.** A relative `iframe[src]` identifies a frame too, so its steps stay in the frame. A recording whose first event is in a frame starts on the tab's address, not the frame's. A text check counts the page and all its frames (`assertions.js::countTextAcross`).
  - **A click that loads a page** kills the recorder bridge before its "after" sample, so the navigation sweep adds the landing to that click (`_apply_landing_sync`). A recorded sign-out is kept the same way. At run time a step that landed where it was recorded to land is not read as an expired sign-in, for that step only (`run.js::landedAsRecorded`). After a recording the app adopts its cookies only when `check_group_sessions_sync` answers "ready".
  - **Prompts.** Electron has no `window.prompt()`. In a host-owned run, when the next step answers a recorded prompt, `page_scripts.armPrompt` makes the next `prompt()` return the answer once. A real Chromium keeps the native path.
  - **The page's OK/Cancel box.** Where a person may be asked (`run.js::mayAskAboutBox`), the page's `confirm()` is replaced for the step (`page_scripts.armBoxShim`): it answers Cancel and notes the words; OK runs the step again with OK armed. Recorded boxes and dry, loop, destructive and scheduled runs keep the browser's own dialog.
  - **A tab the site opens** arrives before anything is loaded in it, and attaching the debugger then crashes Electron, so `_addTab` sets it up on its first navigation or load; `targets` waits for that at most 5 s.
- **Panel:** `BrowserPane.tsx` + `browserStore`. Built like Chrome: tabs, back/forward/reload, an address bar (`_normalizeUrl`: adds `https://`, or searches), a right-click menu and Chrome's keys (`_shortcut`). A tab the person opens is recorded as theirs (`opened_by: user`). A native view floats above the page, so the pane reports its rect on every layout change and hides every view while a dialog or sheet is open. Nothing can be drawn over the page, so a run's state shows as a coloured top edge, header and footer. While a pane is on screen the left navigation steps aside; this is derived, not stored.
- **Isolation:** record and sign-in runs get the in-memory partition `conxa-run-<runId>`. Test runs share the on-disk partition `persist:conxa-test-cache` so the HTTP cache stays warm; cookies and storage are wiped before each test and when the run closes. A test overlapping another live run uses its own in-memory partition. Downloads are saved under `%TEMP%/conxa-studio-downloads/<runId>/` and claimed by URL (`save_download`).
- **Security:** the control channel is loopback-only with a random per-process token. The CDP port is loopback-only too, but it covers every `webContents` in the app's process, including the app window: anything on the machine that can reach it can drive the app. The port is random per launch and never written to disk.

## 4.8 Standalone Runner & Scheduler

Skills can run on a schedule with no chat app open. Schedules and their runs live on the customer's own computers: no cloud scheduler, queue, or schedule sync.

**The daemon is an MCP client.** `scheduler_daemon.js` spawns the same host exe the app uses (`process.execPath` packaged; `node app/server.js` in dev) and drives it over stdio with the vendored SDK client. So `server.js` needs no changes and every engine guarantee applies: auth pre-flight, startup sync, telemetry, the concurrency cap, host locks (now cross-process), parks, deadlines. The transport passes `env: process.env` explicitly (the SDK otherwise filters env vars and the engine boots the wrong dev/prod lane). Scheduled runs pass `watch: true` (a real window, opened minimized, §17.8) and `_trigger: "scheduled"`. The daemon runs one at a time by default.

**Lists.** A schedule that carries a list is run by the app's Python backend (`backend --run-list <job.json>`, `scheduled_list.py`), with the app closed. Without `CONXA_LIST_BACKEND` the list is not run and the reason is recorded.

**Waiting for a person.** A scheduled run that finds nobody signed in keeps its slot, polls every 30 s, retries every 5 minutes and stops after 12 hours (`CONXA_WAIT_POLL_MS`, `CONXA_WAIT_RETRY_MS`, `CONXA_WAIT_CAP_MS`). A step still running after the call is re-checked every 30 s, up to 28 times.

**After a run.** Saved files are copied to `Downloads/Conxa/<workflow>`, the result is added to the run history (200 kept), and a failure, a wait, a list result or a missed run is announced on the computer. A skill that uses an agent (`uses_agent`) cannot be scheduled.

| Module | Role |
|---|---|
| `app/cron_lite.js` | 5-field cron + `nextAfter()` (Vixie dom/dow OR rule, presets, DST-safe). No dependency |
| `app/scheduler_store.js` | One JSON per schedule in `scheduler/schedules/`. Inputs AES-256-GCM encrypted under a machine key (keychain `conxa-session/scheduler-v1`). Atomic writes. `listMeta()` never decrypts |
| `app/scheduler_daemon.js` | 30 s tick; pure `computeActions()`; engine child lifecycle (lazy spawn, 2-min idle kill (§14.15), bounded restart); singleton `daemon.lock` (PID + heartbeat); `state.json`; command inbox; daily logs |
| `app/file_lock.js` | Cross-process platform mutex (§4.6) |
| `app/tray_windows.ps1` | Windows tray (`NotifyIcon`, no deps). Only controls the daemon: actions write command files; exits when the daemon lock disappears |
| `app/scheduler_cli.js` | `schedule …` / `runner …` subcommands |
| `host/cli_schedule.js` | Host shim: resolves the app layer through the `min_host` gate, dispatches argv |

**Missed runs: catch up within grace** (default 60 minutes). A slot overdue by no more than `catchup_grace_minutes` fires; older slots produce one skip record, fast-forwarded to the first slot young enough to fire. Capacity pressure defers (retry next tick) rather than skips, and a deferred slot fires even if the wait outlasts the grace (§14.15); the waiting slots are saved to `queue.json`. A `busy` refusal leaves the slot pending; only completed, failed or error advance it. `run_now` records `last_run` without touching slots.

**Entry points.** App: the Schedule page and chat go through `my_workflow_schedule`; `create_schedule` validates slug and cron and returns the resolved target hosts (so the agent can say which schedules serialize). CLI: `schedule add|list|show|remove|enable|disable|run-now|pause|resume|daemon`, `runner start|stop|status|autostart on|off|setup|doctor`. Autostart writes a per-user Startup shortcut that runs `<exe> schedule daemon` (Windows) or a per-user LaunchAgent (macOS). `doctor` checks Chromium, skill packs, keychain, cron validity, lock-dir writability, and (read-only) Windows AC standby timeout.

```
<CONXA_DATA_DIR>/scheduler/
  schedules/<sch_id>.json     schema: docs/Backend-Schema.md §1.4
  state.json                  daemon is sole writer
  queue.json                  slots waiting for room
  history.json                last 200 results
  list-runs/                  job and status files of a scheduled list
  daemon.lock                 {pid, heartbeat_at}
  commands/*.cmd              {"type":"pause"|"resume"|"quit"|"run_now", …}
  logs/scheduler-YYYY-MM-DD.log
```

**Release sequencing:** subcommand dispatch is a host change (needs `host-v*` + `host-manifest.json`); the rest ships as app updates. Old host + new app: tools absent. New host + old app: subcommands blocked by the `min_host` gate's error.

**One-time schedules.** A cron that names a day and a month runs once, then the scheduler turns it off (`cron_lite.js::isOnce`).

**Limitations:** host locks are per machine, so two runner VMs on one platform can still overlap (`docs/archive/MDs/Runner-Machine.md`). Session lifetime caps unattended use (PROD-4); a dead login fails fast at pre-flight. No Mac tray.
