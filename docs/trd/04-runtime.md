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
        ├── run.js, resolver.js, resolve_adapter.js, cascade.js, recovery.js
        ├── skill_loader.js, sync.js, auth_manager.js, browser.js, tabs.js
        ├── page_scripts.js, tracker.js, run_registry.js, host_lock.js, …
        └── @modelcontextprotocol/sdk etc. via global.__hostRequire (bundled in host)
```

**Bootstrap** (`runtime/host/bootstrap.js`):

1. `env.js` normalizes install, data, app, API, and update-channel paths for every later module.
2. `resume` / `login-done` / `sync` / `schedule` / `runner` subcommands dispatch here (§4.8, §5.3.5, §5.6, §11.4).
3. Normal launch: fetch and verify the signed manifest, optionally activate a newer app layer (§5.7), then `version_manager.resolveCurrent()` → check `version.json.min_host` (pure gate: `host/min_host_gate.js`) → `require` `server.js`. On failure, `version_manager.rollback()` flips `current` to the retained previous version and retries (no re-download).

The `sync` subcommand (the app runs it to download workflows) (`host/cli_sync.js`) enforces the same `min_host` gate before loading the app layer's `sync.js`; an incompatible app layer is skipped and the first launch self-updates the host.

**Source vs deployed layout.** In the repo, host modules live in `runtime/host/` and app modules in `runtime/app/`. `runtime/host-manifest.json` is the authoritative frozen list (verified in CI by `check_host_manifest.js`: every file reachable from `bootstrap.js` must be listed). Edits to listed files ship only with a `host-v*` release. Deployed layouts are flat: the zip stages every app module side by side in `conxa-app/<version>/`.

**Obfuscation, not bytecode.** App-layer files are obfuscated JS (self-defending, rc4 string array). `@yao-pkg/pkg`'s embedded Node differs from official Node builds; `bytenode`'s `fixBytecode` masks the header mismatch, so V8 segfaults silently (0xC0000005). The host exe is built `--no-bytecode` for the same reason (Playwright's selector engine).

**`page_scripts.js` is the only place for browser-context functions.** It's obfuscated with mangled identifiers only (no self-defending/string-array), because Playwright serializes functions passed to `page.evaluate()`/`locator.evaluate()` via `toString()` and re-parses them in the page, where the obfuscator's module-scope decoder doesn't exist. `run.js`, `server.js`, `resolve_adapter.js`, and `drift.js` call into it. Never pass an inline arrow to `evaluate()` elsewhere in the app layer: it throws `ReferenceError` in production.

**The stderr copy of the log never blocks (2026-11-15).** `server.js::log()` writes every line to the file log (the record) and a copy to stderr for whoever launched the runtime (Build Studio reads step progress from it). A launcher that does not read stderr fills the pipe, and on Windows a write to a full pipe blocks the whole thread, so timers, the run deadline and the inspector stop and a run hangs for good (measured: five runtime processes froze at 114-115 KB of log, at the 31st run). Nothing on the main thread writes to stderr: `stderr_sink.js` owns the write on a worker thread behind a 256 KB byte budget and drops lines past it. At exit the worker gets 200 ms to drain; a still-stuck pipe ends the process rather than hanging `process.exit()` on a thread that cannot stop. Studio names a failed step from the result's step key and index, never from these progress lines, so lost lines cost progress rows only. Tests: `test_stderr_sink.js`.

## 4.2 MCP Tools

Defined in `server.js::_toolDefinitions()`:

| Tool | Description |
|---|---|
| `list_skills` | Installed skills, optionally filtered by company |
| `get_skill_inputs` | Input schema for a skill |
| `execute_skill` | Run one skill. Options: `dry_run`, `watch`, `step_overrides`, `review_results`, `resume_from` (below) |
| `execute_sequence` | Run an ordered list of skills in one browser session |
| `get_execution_status` | No args: `{active_runs, awaiting_auth, recent}` (running runs, runs detached waiting for sign-in with each app's `waiting`/`signed_in`/`closed`/`failed`, last 10 outcomes). With `run_id`: that run's `state` (`running`/`awaiting_auth`/`completed`/`failed`/`cancelled`/`paused`/`unknown`) and, once finished, its `summary`. With `run_id` and `wait_seconds` (max 300) the answer waits until the run ends or the time is up. A running run carries `progress` ("step N of M", 1-based; `step` stays 0-based). Every execute call records its outcome (`server.js::_handleTool` -> `run_registry.recordCallResult`), whatever path it ended on. `list_skills` carries a plain `notice` (and every run answer one extra sentence) while the cloud refuses that workspace's sync or tracking key with 401/403 (`access_refused.js`). Also surfaces `waiting_for_host` (§4.6) |
| `cancel_execution` | Cancel a run; `run_id` required when more than one is active |
| `authenticate` | Open sign-in for every app in a skill's group and block (bounded) until done. Args: `skill` or `workspace_id`, `wait_seconds` (default 45, max 600). Returns `{status: signed_in\|waiting\|failed, apps?, message?, next}`. Idempotent: calling again re-waits on the open window. Parks the warm session for the next `execute_skill` (§4.6) |
| `get_runtime_status` | Diagnostics. `staged_runtime_version` is non-null when a host update is activated on disk but this process is the old exe |
| `create_schedule` / `list_schedules` / `delete_schedule` | Local cron schedules (§4.8). `list_schedules` never returns input values |

**Execute-skill options:**

- `dry_run: true` — every step runs except `destructive === true` ones, which are resolved (proving the target exists) but not dispatched (§9.6).
- `review_results: {"<step_index>": {"choice": id}}` — resume payload for a popup-decision pause (§11.4a).
- `span_actions: {"<step_index>": {kind, ...}}` — the agent's next action for an `agent_span` (§11.7).
- `resume_from` alone resumes a hand-over pause; a hand-over can also resume outside MCP (§11.4).
- `step_overrides` — agent-supplied step fixes, the closing edge of Tier B recovery (§10.1).

**One record per call.** A compiled workflow always works on one record. Lists are run by code in the Conxa app, one `execute_skill` call per row (§13.13); the runtime never receives the file, its path or its contents. The one exception is a workflow's own `file_path` input for an upload step. `tool_defs.js::SERVER_INSTRUCTIONS` and the tool descriptions say the same to any MCP caller; nothing on the execution path enforces it.

**Update gate** (`app/update_gate.js`): while `staged_runtime_version` is set, new `execute_skill`/`execute_sequence` calls are refused with "Quit and reopen <host> to finish". Scheduled runs are exempt; the gate releases itself after 3 launches that never picked up the update; `CONXA_SKIP_UPDATE_GATE=1` disables it.

**No `refresh_skills` tool.** Sync runs at startup (§4.4) and again when `execute_skill`'s integrity gate finds a real on-disk checksum mismatch. Before failing that gate, `ensureSkillIntegrity` re-reads the skill's `manifest.json` once, so a long-lived process (Studio's reused sandbox runtime) doesn't fail after a restage on stale in-memory checksums.

## 4.3 No outside-agent registration

Retired 2026-12-05. The engine registers itself with no AI app. Only the Conxa app starts it and talks to it over stdio.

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
    end
    App->>App: reload skill index
    App->>CD: sendToolListChanged()
    App->>Cloud: POST /api/v1/telemetry/runtime-start (fire-and-forget)
```

- **Execution gate:** `execute_skill` awaits startup sync (skill packs + host manifest check). Typically under 1 s. Failures fall through to cached data; a bad manifest signature is treated like a network failure (last verified cached manifest, or skip on first run).
- **Pre-load app update budget:** 3 s manifest timeout, 2 retries × 5 s for the zip. Any failure is swallowed and bootstrap loads whatever `current` points at.

## 4.5 On-Disk Layout

Every updateable component (host exe, app layer, each skill) is a **versioned directory** with a `current` directory junction (`version_manager.js`). Default retention: current + 2 previous, so rollback needs no download. Junctions, not pointer files, because the app, the Startup entry and the scheduler store a literal path to the exe, and junctions need neither admin rights nor Developer Mode.

```
~/.conxa/                              CONXA_DIR
├── conxa-runtime/{vX.Y.Z}/, current   conxa-runtime.exe, keytar.node, version.json
├── conxa-app/{vX.Y.Z}/, current       app modules + version.json
├── manifest.json                      last verified signed manifest
├── chromium/                          Playwright browser (unversioned)
├── skill-packs/{company}/
│   ├── pack.json                      sync_endpoint, tracking, plan, groups[], skill_groups (§5.3); no key
│   └── {group_id|_default}/{skill_slug}/
│       ├── {vX.Y.Z}/                  execution.json, recovery.json, inputs.json,
│       │                              manifest.json (carries group_id), validation.json, version.json
│       └── current
├── resume/{run_id}.cmd                hand-over resume drops (§11.4)
└── logs/runtime.log, recovery.log     JSONL, rotated at 10 MB (recovery.log keeps 3 older files). recovery.log is the local-only run record: every line carries run_id/step_key; it holds resolver scores and the full proof verdict. The cloud tracker never reads it.

%APPDATA%/Conxa/                       CONXA_DATA_DIR
├── cache/sessions/{co}__{appId}_state.json       AES-256-GCM storageState (§5.3)
├── cache/sessions/{co}__{appId}_raw_state.json   plaintext fallback
├── cache/manifests.json               skill index cache
├── data/executions/{id}/state.json, checkpoint.json
├── data/runs/{workflow_id}.jsonl
├── locks/<host>.lock                  cross-process platform mutex (§4.6)
├── run-pictures/                      last screenshot of the last 50 runs; never synced
└── scheduler/                         §4.8
```

## 4.6 Concurrency

Runs execute **truly in parallel, capped**. A queue inside the engine doesn't work: one run's budget (`CONXA_EXECUTION_DEADLINE_MS`) is 210 s and a caller may give up at about 240 s, so a queued run could time out before starting. The Conxa app itself runs one workflow at a time per computer by default (§13.15).

- **Admission** (`run_registry.js`): runs tracked by `runId`, admitted up to `CONXA_MAX_CONCURRENT_RUNS` (default 5, flat; a memory-derived default is deferred as `RT-3-CAP-SIZING`). Past the cap, calls are refused with the in-flight runs named and a pointer to `get_execution_status`, never to `cancel_execution` (the caller didn't start those runs).
- **Browser sessions** (`browser_session.js`): every live Chromium, headless or visible, is a session in one registry, so the cap bounds browser instances. A session is a lease: busy for the whole run, 90 s idle timer starting on release. A concurrent call that finds a leased session gets its own; two runs never share a Playwright context (`tabs.js`'s popup registry and the per-run download listener assume one). Key: `workspace::group::sortedRequiredApps::h|w` (`::host:<runId>` for sessions in the app's own panel). A parked session with the same key is reused and skips pre-flight (this is how `authenticate` and the following `execute_skill` share one Chromium). Visible runs aren't parked. When every slot is leased, an idle session of another key is evicted; if none, the call is refused ("All N browser sessions are currently in use…"). Liveness is `browser.isConnected()` (a closed context doesn't throw from `pages()`).
- **Recovery parks** (`recovery_park.js`) are keyed `${workspace_id}:${slug}`, so one run's park never discards a sibling's. A park holds its lease for `CONXA_RECOVERY_PARK_TTL_MS` (default 180 s). The app's engine process (`runtime_tool.py::_idle_timeout_s`) closes 2 minutes after a call unless the answer shows a run waiting for a person: a question, guard, agent span or proof wait keeps it for the park window plus a minute, a hand-over for its full 30 minutes plus a minute (LFB-040).
- **A run that paused after a sign-in wait (2026-12-11, BUG-29).** A run resumed after its sign-in can pause again (a confirm step, an agent span). The runtime records the pause in `run_registry` (`pause` on the result); `computer_runtime._outcome` asks the person if one is watching, otherwise calls `cancel_execution` with the run id, which discards the park and frees the run slot. Before this, the park held the slot until the runtime restarted. A list run's loop lives in the app's renderer (`renderer/src/lib/listRun.ts`), not in the page, so leaving the page does not stop it.
- **A paused run nobody can answer** (a list row, a schedule) is cancelled at once, so it never holds the computer's run slot.
- **Per-host platform serialization** (`host_lock.js`): runtime isolation doesn't protect the external platform from two runs mutating the same project (lost updates, cancelled deploys, bot detection). A mutex keyed by hostname, from `manifest.target_url` plus every required app host of a group (a group with no sign-in apps still locks its starting-page host; a skill with no resolvable host takes no lock, fail open), is acquired for all hosts atomically, in sorted order, before any browser work (including auth). A blocked run polls every 250 ms; the wait counts against its deadline, fails with a message naming the host and the blocking run, and shows as `waiting_for_host`. Runs on different platforms stay fully parallel. The lock is held through a park.
  - **Cross-process:** with `locksDir` (`<CONXA_DATA_DIR>/locks`), an in-process win must also win a heartbeat-stamped file lock (`file_lock.js`). A lock frees when its file disappears, its PID dies, or its heartbeat is >15 s stale. Filesystem errors degrade to in-process locking (fail open).
- **Everything else is per-run**: the step loop, tab registry, tracker, `runs/{runId}/` download dir, deadline/cancel flags all live in one `execute_skill` closure.
- **Retry budget is shared on purpose**: `retry_budget.js` keys by `${slug}:${stepIndex}` so the budget persists across MCP calls; concurrent runs of the same skill share it (bounded worst case, see its `ponytail:` comment).
- **Limitation:** concurrent `watch: true` runs each get a visible window and compete for foreground focus (`bringToFront()`), except in a host panel, where `host_browser.js` makes `bringToFront()` do nothing and the panel focuses a page only while Conxa is the window in use (PG-03).

## 4.7a Build Studio Browser Panel — tests (BUILD-42, 2026-10-18), recording and sign-in (BUILD-46, 2026-10-20)
> **2026-11-21:** `prepareTestRun` restores a minimized Studio window before a test view is made (a test started at no size could not be trusted); `setMinimized` still holds an already-running test at its size. A run the runtime stops for page size returns `_meta["conxa/couldnt_run"]`, which Studio treats as no test result (Backend-Schema, test outcome classes).

Build Studio reuses the §4.7 seam. A headed test run, a recording and a sign-in all draw their browser inside the Studio window instead of opening a separate Chromium window. Each panel run has a `kind` (`test` | `record` | `signin`); the renderer styles the pane by it.

- **Studio side:** `conxa-builder/electron/browser_panel.js` + `browser_control.js`. `main.js` picks a free loopback port, sets the `remote-debugging-port` / `remote-debugging-address=127.0.0.1` switches before `app.whenReady()`, starts the control server, and exports `CONXA_HOST_BROWSER_CDP` + `CONXA_HOST_CONTROL_URL` into its own environment **before** spawning the Python backend. The backend's runtime child inherits them (`runtime_tool.py` builds `proc_env` from `os.environ`), so `runtime/app/host_browser.js` takes the borrowed-view path with no runtime change. A run that is headless, or a Studio without the panel, never sets them and launches Chromium as before.
- **A finished run keeps its page.** The design shows the final page so the person can check the result themselves. `run_end` therefore only marks the run finished; the view is destroyed when the person closes the panel or a newer run starts (`closeRun`). Execute destroys on `run_end`.
- **Recording and sign-in in the panel (BUILD-46).** The 2026-10-18 decision to keep them in their own window ("can't be added from outside") was reversed after a spike proved each missing piece could be rebuilt (`docs/archive/spikes/in-app-recording-2026-10.md`, Gate A + Gate B). `SessionRegistry.create` decides once per session: `embedded = in_panel and settings.record_in_panel (SKILL_RECORD_IN_PANEL, default on) and both host env vars set`. Otherwise the launched path runs unchanged. How each recorder need is met:
  - **Page size.** A `record` run is a page 1280 CSS px wide, with its viewport sent as `{width: 1280, height: 720, fit: "width"}`. `browser_panel.js` zooms the view like a test run (below); only a minimized window uses `Emulation.setDeviceMetricsOverride` through `webContents.debugger`, issued after the first `loadURL` (attaching earlier crashes Electron). With `fit: "width"` the view fills the pane's rect with no bars: `scale = rect.width / 1280` (above 1 is allowed) and the page height is `rect.height / scale`, kept between `MIN_H` 480 and `MAX_H` 1440 (a short pane centres the page, a tall one top-anchors it). Resizing the pane re-zooms every tab. Every run shrinks with the view's zoom factor (`webContents.setZoomFactor(scale)`, no metrics override): neither Playwright's CDP input nor a person's click inside a cross-site frame is mapped through an override's `scale` (BUG-21), and a device scale factor leaves the layout full size and clipped, whereas under zoom the layout is `pane / zoom` = 1280 CSS px wide and CDP input lands exactly. Zoom is re-applied whenever a page becomes ready (Chromium keeps it per site) and reset to 1 when a run closes; popups adopt the run's size and scale. A viewport without `fit` (an older runtime) still letterboxes at `min(w/1280, h/720, 1)`; a `signin` run has no fixed size — the page fills the pane. The `scale` op returns `{scale, width, height}`; the screencast derives the page height from the frame's aspect (the view is the page box), makes the video `1280 × first-frame height` and reshapes later frames top-anchored if the pane was resized. `videos.json` gains `width`/`height`; compile maps bboxes against them.
  - **Who may change the page size.** The size is one shared setting per page inside Chromium, and every client that writes it overwrites the others. Playwright's `page.screenshot()` sends `Page.captureScreenshot` *with a clip*, after which Chromium restores the page to the native display scale (DPR 1.25 on a 125% screen): the page is drawn too big and clipped, and re-sending the same override is a no-op, so only clear-then-set repairs it. The rules that follow from that: (1) only the two host panels (`conxa-builder/electron/browser_panel.js`, `conxa-execute/app/electron/browser_panel.js`) set or clear the size; (2) every runtime screenshot goes through `runtime/app/page_geometry.js::capture` (raw CDP, no clip); (3) a panel reads the real `innerWidth × innerHeight @ DPR` back when a page becomes ready and, if it drifted, clears then sets (`_ensureGeometry`), and the control op `ensure_geometry` does the same for every tab of a run on request; (4) before each step a host-owned run calls `checkGeometry`, which measures the live page (width 1280 give or take a pixel, height at least `MIN_H`; any height and any DPR is right, since a zoomed page reads screen DPR × zoom) and probes that a mouse move lands where it was aimed and asks the host to repair it, and a page still at the wrong width ends the run as an app fault (`faultKind: "page_size"`, before any recovery). A host too old to know `ensure_geometry` only produces a warning. `conxa-cloud/tests/test_page_geometry_single_owner.py` fails the build if anything else writes the size or calls `.screenshot(` in `runtime/app`. A tab that shows a PDF is not checked: Chromium's viewer ignores the view's zoom, and the tab has no element a step can act on (PG-08). A no-clip capture on a scaled display is `1280 × scale` pixels wide, the same picture at a higher resolution; nothing in the runtime reads pixel coordinates from it.
  - **A run's page behaves the same whether or not it is on screen (2026-11-14).** Showing the page is presentation; hiding it (another tab, a dialog over the pane, a folded pane, a covered or minimized window) must never resize, pause or blind it. Measured in a scratch Electron 42 probe: a view that was shown at size and is then hidden (`setVisible(false)`), set to 0×0 bounds or minimized still reports 1280×720, runs `requestAnimationFrame` and timers, and receives CDP mouse input, but **a view born at 0×0 reads 0×0**, and **`Page.captureScreenshot` never answers** while the view is not drawn (the runtime's failure report used to wait its full 30 s). So: (1) the panel never shrinks a view it is not showing: `_hideView` is `setVisible(false)` and the view keeps its bounds; a zero rect from the renderer (folded pane, minimized window) hides the views and leaves every size and scale alone (`hideAll`, `_paneHidden`); (2) the panel, not the renderer, places every new tab: `_addTab` lays the run out at once from the run's rect (a test run's first view from the last pane rect, `_lastRect`), so a step that opens a tab reads a real size right away; `ensureGeometry` lays the run out again when re-applying the zoom did not fix a page; (3) control op `capture` (both panels) takes a still with `webContents.capturePage({stayHidden, stayAwake})`, which answers in every state; `page_geometry.capture` gives its own CDP screenshot 1.5 s on a host-owned page, then asks the host (`host_browser.capture`), and a host too old for the op just returns no still. The capture is the view at its on-screen scale, so it is a fallback, never the first choice. `backgroundThrottling` was measured and changes nothing, so it is not set. **Not verified:** a full test replay through the packaged Studio with the window minimized mid-run, which needs a compiled workflow and a live site; the size fault now also logs the measured size (`fault_detected.live`) so the next one can be read. **Minimized window (2026-11-17, BUILD-103 (1)):** a view made or sized while Studio's window is minimized reads 0×0 until restore (Electron 42 probe), so a test started or opening a tab while minimized stopped at step 1. `main.js` reports the window's `minimize`/`restore` to `browser_panel.setMinimized`: while minimized every fixed-size (record, test) run's tabs are held at `viewport.width` × the last pane height by `Emulation.setDeviceMetricsOverride` (DPR 1, `scale` 1) at zoom 1, including tabs opened meanwhile (`_emulate`); at restore the override is cleared, the pane zoom comes back and the shown run is laid out again. Record runs already hold an override and are unchanged. The window is never brought back up for a test. Probe: with the override a minimized page reads 1280×720, takes CDP clicks, and `capturePage({stayHidden, stayAwake})` returns a real still (the first capture of a never-drawn view can fail with `UnknownVizError`, so `capture` tries once more after 700 ms); the CDP screenshot answers only while the view is visible, so a hidden page's still still comes from the host op.
  - **Video.** `recorder/screencast_video.py::ScreencastVideo` rebuilds what `record_video_dir` did: a raw CDP WebSocket per page target (`Page.startScreencast`, JPEG) fed into Playwright's own ffmpeg at a constant 25 fps, repeating the last frame, back-filled from `start_wall_ms`, cropped back to CSS pixels by the panel's scale. It writes the same contract compile reads (§6.4): `recording.webm` / `recording-<tab>.webm` + `videos.json`. Frame extraction is unchanged.
  - **Scripts and bindings per page, never context-wide.** Playwright's one CDP context is Electron's default session and holds Studio's own window and other runs' views. `_classify_pages_sync` asks the panel which devtools targets belong to the run (control op `targets`) and only those pages are adopted (`_adopt_run_page_sync`: page-level `expose_binding` + `add_init_script` for the bridge and dialog override, plus the usual listeners). A sign-in page gets only membership and a close handler.
  - **Sign-in state.** Seeding and capture go through the run page's own CDP session (`host_view.py::seed_storage_state` / `capture_state`, the §4.7 AUTH-20/21 pattern). learn_auth's LIVE capture opens a background tab in the same run (control `new_tab`, `focus:false`), observes it, reads its cookie names from that partition, and closes it; OUT/RELOAD stay standalone headless probes. Known limit: `localStorage` of an origin whose tab already closed keeps what the previous save held.
  - **Owning the browser.** Teardown stops the videos, disconnects (`browser.close()` on a CDP connection only disconnects and drops the page scripts) and posts `close_run`. The panel closes a `record`/`signin` run whose last tab closed, which the recorder sees at once as "the browser closed". Downloads are claimed through `save_download`. Window raising (`bring_to_front`, `AllowSetForegroundWindow`) is skipped. Teardown only runs after the recorder's shutdown drain (≥ 5 s of pumping the live pages for late events), so the pane does not wait for it: when a recording card reaches `saving` / `saved` / `discarded`, `RecordingCard` calls `browserStore.releaseRun`, which drops the run from the renderer at once and ignores its late tab updates until the panel's `closed` message arrives.
  - **Where it is drawn.** A conversation-led recording or sign-in shows in the right-hand `BrowserPane` with its controls (the live card mirrors them through `browserStore.flow`). A Group-page Connect shows in the same right-hand `BrowserPane`; its Done and Cancel stay on the app's row. `SignInPane` is only the dock for the separate window when there is no panel. A caller with nowhere to draw the view — any dialog, since a native view is hidden while a dialog is open (`RunGateDialog`, `RecordWorkflowDialog`) — passes `in_panel: false` and keeps the separate window (and, for sign-in, the docked `window_rect` placement).
- **Section heading identity (2026-11-16).** `bridge.js::sectionHeading` records, for every action, the text of the last heading (`h1`–`h6`, `[role=heading]`) before the element in document order, measured from its outermost shadow host. It is kept in `extras.section_heading`; `extras.shadow_path` now also persists the bridge's host chain, which was computed and then dropped on save. `build.py` puts the heading on `ElementFingerprint.section_heading`, and never an email-bearing heading. The runtime's `extractDescriptor` computes the same value (`sectionHeading`), and `resolver.scoreCandidate` charges it (weight 0.15) only when both sides have one. Identical twins in different sections then separate by ≥ 0.15, twins in one section are still refused, and older packs score as before. It is not part of the stable hash.
- **Exact beats contained in element scoring (2026-11-16).** Locators match contained-in text/role names on purpose (c320dba, 2026-09-07). `resolver.js::scoreCandidate` therefore grades name and text agreement: the same words (after dropping a keyboard-shortcut tail on the live side) score full, contained-in scores `CONTAINED_CREDIT` (0.4), so alone it stays under the 0.5 confidence threshold, and a look-alike with a longer name is never acted on through text alone. A fingerprint role that is only the tag with no implicit role (`comparableRole`) and anchor phrases written as selectors (`textAnchor`) are not charged. In text checks (`assertions.js` text_present and `page_scripts.countTextOccurrences`), what visible text boxes hold counts as on the screen. Password, hidden and file inputs are never read. Contained-in never cuts a number in two ("Pick item 2" is not part of "Pick item 27"), and among several candidates a live name that drops a number of the recorded one earns no contained credit (`textCredit`'s `keepNumbers`); several candidates that all score under the confidence threshold are a miss, not a tie, so the locator keeps looking within the action budget. A rename heal never crosses a different number (`slightRename`); a count that disappears altogether ("Inbox 3" to "Inbox") still heals. A name that differs from the recorded one never acts on its own score: `resolution.js::nameDoubt` (names differ by `resolver.js::sameName`) lets the element act only at `ACT_AT_SCORE` with the name counted, which in practice means the person chooses (§13.11); the same name at any score, or no name on either side, is untouched.
- **Frames identified by a relative src; text checks inside frames (2026-11-16).** `frame_utils._iframe_fingerprint_from_attrs` keeps the `iframe[src=…]` signal for a relative src (checked against the frame's own URL with `urljoin`); before, such a frame (no id/name/title, common on demo and embed pages) got no signal and was silently dropped from `frame.chain`, so its steps compiled as top-page steps. `start_and_tabs.py::_insert_start_navigate_step` opens the tab's URL, not the frame document, when the first event is inside a frame. `assertions.js::countTextAcross` counts a text check's words over the page and all its frames, before and after the step, so a result shown inside a frame can be "new" and prove the step (it read the top document only: 0 before, 0 after). `completion_checks.py::_unproven_end` asks "How can we tell it worked?" with only a typing box when the last acting step has no required check or completion checks but its `video_context` shows the screen changed.
- **Where a page-loading click lands, and a recorded sign-out (2026-11-16).** A click that loads a new document kills the bridge before its "after" sample (bridge.js `_applyAfter`), and the navigation sweep skips renderer-initiated loads, so such a click used to keep no `url_delta` (the last step of a recording had no landing at all). The sweep now queues a `_landing` payload behind the action when a renderer-initiated, cross-document load commits right after an interaction; `_apply_landing_sync` writes `post_condition` {classified_effect: navigation, url_delta} onto the last action taken on the page that was left (never over a stronger effect or an existing landing; a later bridge amend keeps it). A click-caused `manual_navigate` onto a sign-in page is kept (`to_sign_in`) only for `navigation_effects.py` to fold onto its click; anything else on a sign-in page is still dropped. In the runtime, `run.js::landedAsRecorded(step, page)` (the step's own `url_pattern` evidence matches the page) makes a sign-in page or an `auth_expired` text at that address the step's result: `isAuthFailure` (run.js and server.js), `detectFault`, the completion gate and the `failure_signal` probe all apply it. Scoped to that one step: any other step landing on sign-in is still a dead session. Studio's group write-back after a recording now adopts the recording's cookies only once `check_group_sessions_sync` answers "ready" for them (run in the background after Finish), so a recording that signs out never replaces a working session.
- **Prompts in a host-owned browser (2026-11-16).** Electron does not implement `window.prompt()`: under CDP an alert and a confirm arrive as Playwright dialogs, a prompt raises nothing and does nothing (verified in a bare Electron view). The recorder already sidesteps this (its dialog server replaces the page's dialogs). On replay in a host-owned run (the app's browser pane), `run.js`'s one-step-ahead dialog pre-arm also calls `page_scripts.armPrompt` in every frame when the next step answers a recorded prompt: the next `prompt()` returns the recorded/given answer (`null` for a recorded Cancel), once, and restores the page's own. The `dialog_accept`/`dialog_dismiss` handler then sees `takePromptAnswered` and returns instead of waiting `CONXA_DIALOG_WAIT_MS` (120 s) for an event that never comes. A real Chromium keeps the native dialog path.
- **The page's OK/Cancel box in a host-owned browser (2026-11-25, BUILD-117 (4).1).** Electron's own box stays on screen after a late answer and disables Studio's window (spike, Electron 42.3.0). Where a person may be asked (`run.js::mayAskAboutBox`), the page's `confirm()` is replaced for the step (`page_scripts.js::armBoxShim`): it returns Cancel at once and notes the words. The run parks with `info.shim`; OK runs the step again with OK armed, Cancel only re-checks it. Recorded boxes (the next step answers them) and dry, loop, destructive and scheduled runs keep the browser's own dialog path.
- **A tab the site opens (2026-11-16).** A popup or `target=_blank` tab comes through `setWindowOpenHandler`'s `createWindow` before Chromium has loaded anything into it, and attaching the debugger to a never-navigated `webContents` crashes Electron (the whole app, no message). So `browser_panel.js::_addTab` sets up such a tab's emulation and devtools target id only on its first `did-navigate` / `dom-ready` / `did-finish-load`; `targets` waits for that at most 5 s, so a tab that never loads cannot hold the recorder. Tabs the panel creates itself load their marker first and are wired at once, as before.
- **Panel:** `BrowserPane.tsx` + `browserStore`. Built like Chrome: a tab strip (favicon or spinner, title, ×, middle-click closes, **+** opens a tab), back / forward / reload-or-stop, an address bar that loads a URL, adds `https://` to a bare host (`http://` for localhost/IPs) or searches Google (`browser_panel.js::_normalizeUrl`), a right-click menu (`_contextMenu`: open link in new tab, copy link, cut/copy/paste, back/forward/reload) and Chrome's keys caught inside the page through `before-input-event` (`_shortcut`: Ctrl+T/W/L/R, Ctrl+Shift+R, F5, F6, Alt+D, Alt+←/→, Ctrl+Tab/PageUp/PageDown, Ctrl+1–9). A tab the person opens (`personTab`, IPC `panel:new-tab`) is an ordinary run tab with no opener, so the recorder records it as `opened_by: user` and a typed address as `manual_navigate` (the marker page reads as `about:blank` in `from_url`) — verified against real Electron. Folds to a strip, resizes with a focusable divider. A native view floats above the page, so the pane reports its rect to the main process on every layout change (`panel:bounds`) and hides every view (`panel:hide`) while a dialog or sheet is open (`useNativeViewRegion`). Nothing can be drawn over the page, so a run's state lives in a coloured top edge (blue getting ready, amber sign-in, red recording, grey paused), the header and the footer. A record/sign-in pane can widen, folding the conversation to a 64 px rail. While any pane is on screen the left navigation steps aside (`resolveBrowserLayout` → `navMode: 'hidden'`, 60 % default width); it is derived, not stored, so folding or closing the browser restores the person's own navigation setting, and the navigation toggle only flips a per-run `browserStore.navShown` (navigation back as the rail).
- **Isolation:** record and sign-in runs get the in-memory partition `conxa-run-<runId>`. Test runs share the on-disk partition `persist:conxa-test-cache` so the HTTP cache stays warm between tests (a cold cache per run made tests crawl on slow networks); cookies and site storage are wiped before each test (`prepareTestRun`, awaited by `new_view`) and when the run closes. A test overlapping another live run on the shared partition falls back to its own in-memory one. The cache itself (not cookies) stays on disk between sessions; popups open as tabs; downloads are saved silently under `%TEMP%/conxa-studio-downloads/<runId>/` and claimed by URL through the control channel (`save_download`).
- **Security:** the control channel is loopback-only with a random per-process token. The CDP port is loopback-only too, but it covers every `webContents` in Studio's process, including the app window itself. Anything on the machine that can reach `127.0.0.1:<port>` can drive Studio, which is the same exposure Execute already accepts. The port is random per launch and never written to disk.
- **Verified** in a real Electron process (scratch harness, not committed): a Playwright `connectOverCDP` client found the borrowed view by its marker URL, navigated it, typed into it, saw a `window.open` become a second tab (no stray window), claimed a silently-saved download, and the finished page stayed until `closeRun`. 12/12 checks. **Not verified:** a full skill replay through the packaged Studio, because that needs a compiled workflow and a live site.

## 4.8 Standalone Runner & Scheduler

Skills can run on a schedule with no chat app open. Schedules and their runs live on the customer's own computers: no cloud scheduler, queue, or schedule sync.

**The daemon is an MCP client.** `scheduler_daemon.js` spawns the same host exe the app uses (`process.execPath` packaged; `node app/server.js` in dev) and drives it over stdio with the vendored SDK client. So `server.js` needs no changes and every engine guarantee applies: auth pre-flight, startup sync, telemetry, the concurrency cap, host locks (now cross-process), parks, deadlines. The transport passes `env: process.env` explicitly (the SDK otherwise filters env vars and the engine boots the wrong dev/prod lane). Scheduled runs pass `watch: true` (a real window, opened minimized, §16.8) and `_trigger: "scheduled"` (visible in `execute_start` logs and the run registry).

| Module | Role |
|---|---|
| `app/cron_lite.js` | 5-field cron + `nextAfter()` (Vixie dom/dow OR rule, presets, DST-safe). No dependency |
| `app/scheduler_store.js` | One JSON per schedule in `scheduler/schedules/`. Inputs AES-256-GCM encrypted under a machine key (keychain `conxa-session/scheduler-v1`). Atomic writes. `listMeta()` never decrypts |
| `app/scheduler_daemon.js` | 30 s tick; pure `computeActions()`; engine child lifecycle (lazy spawn, 2-min idle kill (§13.15), bounded restart); singleton `daemon.lock` (PID + heartbeat); `state.json`; command inbox; daily logs |
| `app/file_lock.js` | Cross-process platform mutex (§4.6) |
| `app/tray_windows.ps1` | Windows tray (`NotifyIcon`, no deps). View-only: actions write command files; exits when the daemon lock disappears |
| `app/scheduler_cli.js` | `schedule …` / `runner …` subcommands |
| `host/cli_schedule.js` | Host shim: resolves the app layer through the `min_host` gate, dispatches argv |

**Missed runs: catch up within grace.** A slot overdue ≤ `catchup_grace_minutes` fires; older slots produce one skip record fast-forwarded to the first slot young enough to fire. Capacity pressure defers (retry next tick) rather than skips, and a deferred slot fires even if the wait outlasts the grace (§13.15). A skip is announced on the computer. A `busy` refusal leaves the slot pending; only completed/failed/error advance it. `run_now` records `last_run` without touching slots.

**Entry points.** App: the Schedule page and chat go through `my_workflow_schedule`; `create_schedule` validates slug and cron and returns the resolved target hosts (so the agent can say which schedules serialize). CLI: `schedule add|list|show|remove|enable|disable|run-now|pause|resume|daemon`, `runner start|stop|status|autostart on|off|setup|doctor`. Autostart writes a per-user Startup `.lnk` to `<exe> schedule daemon`. `doctor` checks Chromium, skill packs, keychain, cron validity, lock-dir writability, and (read-only) Windows AC standby timeout.

```
<CONXA_DATA_DIR>/scheduler/
  schedules/<sch_id>.json     schema: docs/Backend-Schema.md §1.4
  state.json                  daemon is sole writer
  daemon.lock                 {pid, heartbeat_at}
  commands/*.cmd              {"type":"pause"|"resume"|"quit"|"run_now", …}
  logs/scheduler-YYYY-MM-DD.log
```

**Release sequencing:** subcommand dispatch is a host change (needs `host-v*` + `host-manifest.json`); the rest ships as app updates. Old host + new app: tools absent. New host + old app: subcommands blocked by the `min_host` gate's error.

**One-time schedules.** A cron that names a day and a month runs once, then the scheduler turns it off (`cron_lite.js::isOnce`).

**Limitations:** host locks are per machine, so two runner VMs on one platform can still overlap (`docs/archive/MDs/Runner-Machine.md`). Session lifetime caps unattended use (PROD-4); a dead login fails fast at pre-flight. No Mac tray.
