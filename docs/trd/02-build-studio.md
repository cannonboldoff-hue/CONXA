# 2. Build Studio

## 2.1 Process Architecture

```
┌──────────────────────────────────────────────┐
│  Electron main (electron/main.js)            │
│  window lifecycle, IPC bridge (preload.js),  │
│  spawns Python backend, deep-link auth       │
└────────────────┬─────────────────────────────┘
                 │ IPC (contextBridge)
┌────────────────▼─────────────────────────────┐
│  React renderer (Vite + TS)                  │
│  electron/renderer/src/                      │
│  Chat tab, Builder tab, Human Edit, Schedule │
│  (screens: docs/UI-UX-Brief.md §2)           │
│  State: Zustand (editorStore.ts)             │
└────────────────┬─────────────────────────────┘
                 │ lib/ipc.ts → window.conxa.send()
┌────────────────▼─────────────────────────────┐
│  Python backend (python/backend.py)          │
│  newline-delimited JSON-RPC over stdio       │
│    request  → {id, type, payload}            │
│    result   ← {id, type:"result", result}    │
│    error    ← {id, type:"error", code, msg}  │
│    event    ← {type:"event", id, ...}        │
│  One thread per request; background asyncio  │
│  loop for Playwright                         │
└──────────────────────────────────────────────┘
```

Handlers live in `python/handlers/` (one mixin per domain, `protocol.py` holds `_CommandError` and event emission).

**Editor assets are streamed, not inlined.** `editor/assets.py::asset_url()` returns a `conxa-asset://local/<relative-path>` URL (validated against `settings.data_dir`, no disk read). `main.js` registers `conxa-asset` as a privileged scheme and streams the file from `<CONXA_STUDIO_HOME>/data` only when an `<img>` requests it, so editor round-trips don't grow with workflow size.

## 2.2 Backend Commands

Every command is a method `cmd_<name>` on a mixin in `python/handlers/`. The code is the list; this table says where to look (`git grep "def cmd_" conxa-builder/python`).

| File | What its commands do |
|---|---|
| `session.py` | App health, first-run downloads (`bootstrap`, `deps_*`), Clerk sign-in (§5.2), company AI test, raw start/stop of a recording, file picker and page dialog answers |
| `legal.py` | Terms and privacy acceptance (§5.2) |
| `conversation.py` | Chats, conversation threads, lifecycle reads, confirm cards (`card_action`, `flow_do_action`) (§7.4a) |
| `understand_flow.py`, `workflow_flow.py`, `compile_flow.py`, `question_flow.py`, `answer_flow.py`, `test_flow.py`, `approve_flow.py`, `autofix_flow.py` | The build path, step by step: `flow_begin` → sign-in → record → understand → `flow_compile` → `flow_test_run` → `flow_approve`. Approve signs off and submits; there is no publish step |
| `compile.py` | `compile`, recompiles after an edit |
| `workflows.py`, `publishing.py`, `test_run.py` | Create, rename, regroup, pin, archive, delete and name check; build and publish the package, its versions; one test run |
| `workflow_editor.py` | Every Human Edit change: steps, branches, inputs, popup policy, undo/redo, sign-off |
| `copilot.py` | Chat edits proposed as accept/reject changes (§7.4) |
| `groups.py`, `group_sign_in.py` | Groups, their apps and per-app sign-in (§5.3) |
| `my_workflows.py`, `run_chat_flow.py`, `lists_schedules.py` | Running: installed workflows, run chat, lists, schedules, attached files, AI-fix submit, practice install (§13) |
| `cloud_sync.py`, `notifications.py` | Workspace sync, own access and usage, bug reports, the bell |
| `app_graph.py` | App maps (§11.5) |
| `skill_packages.py`, `runs.py` | Compiled workflow documents, metrics, failure evidence |
| `ai_calls.py`, `cloud_calls.py`, `pack_upload.py` | No commands: which AI a job uses, calls to the cloud and compile credits, sending a pack to the cloud |

## 2.2a Two-tab shell (2026-12, technical track)

- `GET /me` also returns `can_chat` (runner role, org admin or dashboard admin), `can_build` (builder role or admin) and `build_group_ids` (groups where the person holds `create`), all false/empty when revoked. The app never works these out itself.
- **Chat tab.** Chat rows in `data/chats/index.json` carry `pinned`, `archived`, `title_locked`, `mode` (`run` = Chat tab, `plan` = the older planning chat; rows without `mode` read as `plan`). `run_chat {message, chat_id?}` saves both turns to `chat:<id>` and names the chat after its first message (`chat_title` task, Running AI, 3 to 6 words, only the first message sent, event `{phase:'chat_title'}`); the model is sent exactly what it was before. A renamed chat is never re-titled.
- **Run log.** `my_workflow_run {log_id?}` / `list_step {log_id?}` stream `{phase:'run_log', log_id, line:{step,text,state,ts}}` (`conxa_compile/plain_log.py`: generic words for any step that types, chooses, uploads or reads a value; never a typed or read value) and `{phase:'run_detail', log_id, entry:{phase,ms}}` (codes only). `my_workflow_stop {log_id}` asks the engine to cancel that run. No new panel kind: a run already borrows the host browser view.
- **Approve submits.** `flow_approve` signs off, then submits with the next patch version (`submitted`, `version`, `submit_error`); a failed submit keeps the approval, sets `submit_pending`, and `sync_now` retries. The `publish` action no longer exists; the admin still releases.
- **Bell.** `notification_list|mark_read|mark_all_read`, push `{phase:'notice'}`; routes must match `^/[a-z0-9/_-]*$` (else `/chat`). A run's own message is never in a note; `services/event_outbox.py` collects code-only events and sends them to `POST /api/v1/events` (§16.8).

## 2.3 Data Directory

`~/.conxa/` (dev: `~/.conxa-dev/`), or `CONXA_STUDIO_HOME`. Each signed-in account has its own folder (`services/account_switch.py`), so two people on one computer never see each other's work.

```
~/.conxa/
├── deps/                       shared by all accounts (§2.4)
│   ├── chromium/  conxa-runtime/{ver}/  conxa-app/{ver}/
│   └── installed.json  manifest-cache.json
└── accounts/{account key}/
    └── data/                   (SKILL_DATA_DIR)
        ├── workflows/{workflow_id}/workflow.json, thread.jsonl
        ├── groups/             groups and their apps
        ├── auth/builder.json   saved sign-ins, locked on disk; NEVER in build output (§16.9)
        ├── sessions/{id}/      events.jsonl, screenshots, video: never synced
        ├── skills/             {skill_id}.json + assets/, edits.jsonl (reviewer edit log)
        ├── skill-packs/{workspace_dir_slug}/
        │   ├── pack.json       sync endpoint, tracking, skill_groups (§5.3)
        │   └── {group_id|_default}/{skill_slug}/execution.json, recovery.json, inputs.json
        ├── runs/{workflow_id}.jsonl
        ├── chats/  shell/      chat history, pins, bell: never synced (§16.6)
        └── kv/                 filesystem DB fallback
```

`workspace_dir_slug(workspace_id)` is a character-safety transform, not an identity.

## 2.4 Bootstrap

`services/bootstrap.py::ensure_all()` runs on every start:

1. Fetches `GET /api/v1/updates/deps-manifest` (public, cached 24 h). If the fetch fails, the installed copies are used.
2. Installs Chromium and, at the same time (`ThreadPoolExecutor`), downloads, SHA-256 checks and extracts each outdated part: the runtime host (`conxa-runtime` + `keytar`) and the app layer (`conxa-app`). On a Mac it takes the build for its own chip (§18). The manifest may still list `nsis`; the app ignores it.

Parts already present at the right version are skipped.

## 2.5 Guided tour hint injection (BUILD-79)

`electron/tour_hint.js` draws a note inside the page only when all hold: run kind is `signin` (auth mode installs no recorder bridge, so nothing is captured), the page host equals the Conxa website host (`CONXA_WEB_ORIGIN`), and a hint is set (`browser_panel.js::_tourAllowed`). Record and test runs never receive it, because hint DOM and clicks would reach the recording video, DOM snapshots and trusted-click events. The practice company at `/practice` is a Cloud frontend route that needs a sign-in but no workspace; its data lives in the browser only.

## 2.6 Practice demos: guided recording and stored answers (BUILD-118)

Studio never draws into a record run, so the step-by-step guide lives in the practice website itself (`conxa-cloud/frontend/app/practice/_guide.tsx`). `handlers/session.py::cmd_start_recording` adds a `practice_guide=<demo>` cookie (expires in 10 minutes, readable by the page) to the record run's starting state only when the workflow's starting page is one of the four demo start pages (`conxa_compile/practice/replay.py::demo_for`). The page copies it to `sessionStorage` and deletes it, so it never reaches a saved sign-in, a test run or build output. The guide draws a ring and a note in a shadow root (no clicks of its own) and, with window-capture listeners that run before the recorder's, ignores every trusted pointer or key event outside the control it points at. If a control never appears for 15 s the block lifts.

A recording that does exactly the demo's steps gets its model answers from `conxa_compile/practice/replays/<demo>.json`. `replay.begin` runs at two points (`understand_flow.py::_flow_understand`, phase `understand`; `compile.py::cmd_compile`, phase `compile`) and compares `fingerprint(events)` (action, element text, typed value and page path of each person-made event; no times, no ids, no event numbers) with the bundle's. On a match `LLMProxyClient._asked` hands back the next stored reply per task before any request leaves the machine (never for chat tasks), and `video/track_a.py` skips the video upload and does not cache the empty result. The local reply cache (`llm_cache.read_cached`) is bypassed while a demo is captured or replayed, so the stored answers stay in call order.

The recorder numbers events, and Conxa numbers timeline rows, in an order that shifts by chance between two identical recordings (the page-load event lands before or after the next click; a long pause adds a row). Stored replies name steps by those numbers (`r4`, `rec4`, `click:3`, `confirm:rec9`), so each stored entry keeps a `frame`: every object of its request that carried an id, with a signature of what it is (the object minus its ids and minus fields that depend on video, order or pace). `take` renumbers the reply by matching the n-th stored object of each signature to the n-th in this request. Observation rows (a pause, something seen off the page) may be missing on either side; a list entry about one that is gone is dropped. Anything that cannot be lined up (a different set of objects, an id inside a sentence, an id with no new home) returns nothing and the model is asked instead. One slot, one workflow at a time. `CONXA_PRACTICE_CAPTURE=1` saves every reply with its frame to `data/sessions/<id>/practice_capture.json` for building a bundle. A recording also matches when only a drop-down was clicked an extra time or a date box reported several picks (`fingerprint(..., loose=True)`, stored as `fingerprint_loose`; a bundle is matched on either). All four demos have a bundle (`replays/support.json`, `onboarding.json`, `billing.json`, `leave.json`); redo one when a model prompt changes. On an irreversible step inside a table row, the outcome check ("How can we tell it worked?") is asked before the row-lock question, and `editor/patch_gate.py` lets a patch that only adds the outcome check pass before the row is confirmed (each answer used to be refused while the other was missing); publish still refuses an unconfirmed row (`handlers/workflows.py::_require_confirmed_entity_bindings`). Tests: `conxa-cloud/tests/test_practice_replay.py`.

**Sign-in before a demo records.** A record click needs only the group's Google sign-in, except for a practice demo: it needs the practice company's sign-in and never Google (`handlers/session.py::recording_sign_in_needs`), because the practice guide cannot walk a person through a sign-in page.

**Practice demos never cost anything (BUILD-120).** A workflow that starts on one of the four demo pages is a demo (`replay.is_demo`; `model_blocked` is true outside a `CONXA_PRACTICE_CAPTURE=1` run). For it: `Backend._install_proxy_router(workflow=...)` installs an `LLMProxyClient(blocked=True)`, which returns a stored answer or `None` and never sends a request (`_asked` and `_post`), so a missing answer is answered by the code's own default; `cmd_compile` reserves, commits and refunds no compile credit and `_flow_understand` makes no entitlement call and uploads no video (`run_track_a(no_video=True)`); the chat harness makes no model call and posts no suggested change (`harness._is_demo_thread`); the test run is a plain dry run; answer memory and the app map neither feed nor learn from it (`compile_flow.py`); the workflow cannot be signed off or published (`practice_workflow`, `cmd_sign_off_workflow`, `cmd_publish_skill_pack`). The guide's cookie is stripped before a recording's session is written back to a saved sign-in (`replay.without_guide_cookie`). The practice site resets its fake data when a guided demo starts (`app/practice/_data/store.ts`), so ids and counters are the same on every run. Tests: `test_practice_demo_airgap.py` (network made fatal; no credit; no video; blocked client).

**Running a practice workflow (2026-12-28).** `conxa_compile/practice/installed.py` puts it in its own folder of the account's runtime home, `skill-packs/practice`: no `sync_endpoint` (sync skips it, and no company sign-in or computer slot is used), `tracking.enabled: false`, and `pack.practice` = the demo and the values Chat fills in (the passing test's inputs). `computer_runtime.installed_workflows` and the engine read it like any pack. `cmd_run_chat` answers a message naming one by code (`run_chat.match_name`, `overrode`, so **Run now** is always the person's press) and never sends a practice name or run to the model, not even for the chat's title; `_audit_run`, popup answers, skipped steps and learned steps send nothing. Staff who only run get the four in `practice/ready/` through `practice_install`, which swaps in the app's own web address and recomputes the manifest checksums. The engine still asks for the `practice` workspace's run policy before a run (no workflow name, no typed value), as a test run does for the local workspace.

**Air-tight guide (BUILD-120).** Studio: `TourLayer.tsx` locks a step whether or not its control is measured yet (a transparent full-window blocker until it is), never lifts the lock on its own, blocks Tab and every key outside the target, and offers "Leave the tour" after 15 s of a missing control. `window.conxa.tourLock(true)` tells the main process to run the browser panel locked (`browser_panel.js::setDemoLock`): shortcuts swallowed in `_shortcut`, no context menu, popups denied, and `panel:new-tab`, `panel:navigate`, `panel:close-tab`, `panel:select-tab` refused in `main.js`; a test run is never locked. The practice site's guide (`_guide.tsx`) blocks pointer, key, keyup, keypress, beforeinput, drag, drop, select and submit events outside the target, also after the last step. Answers: `ClarifyQuestionCard` greys out every option that is not in the demo's `answers` list (`tourScripts.ts`, `isAllowedAnswer`) and fixes the tick boxes. The tour continues past the test: `cmd_flow_approve` answers a demo with `practice: true` (no sign-off, no release count) and installs the package its test built, so the guide goes on in the real Chat tab; the closing step is a blue pop-up in the tour's colour. The window itself is never locked: minimize, maximize, resize, move and close always work during the tour (`WindowTitleBar.tsx` buttons sit above the blocker).
