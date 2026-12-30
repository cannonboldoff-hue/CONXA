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
│  State: Zustand stores (renderer/src/store/) │
└────────────────┬─────────────────────────────┘
                 │ lib/ipc.ts → window.conxa.cmd() → bridge.js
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

`main.js` restarts a backend that exits, up to 3 times (the count resets after 60 s of healthy running), then shows the engine as stopped with a restart button. An account switch restarts it without using that budget. Only one copy of the app runs, and `conxa-studio://` links go to it. With the app closed, a scheduled list runs as `backend.py --run-list`.

**Editor assets are streamed, not inlined.** `editor/assets.py::asset_url()` returns a `conxa-asset://local/<relative-path>` URL (validated against `settings.data_dir`, no disk read). `main.js` registers `conxa-asset` as a privileged scheme and streams the file from the signed-in account's `data/` folder (§2.3) only when an `<img>` requests it, so editor round-trips don't grow with workflow size. The same scheme serves a test run's failure screenshots (`sandbox-evidence/...`, from `sandbox/data/runs`).

## 2.2 Backend Commands

Every command is a method `cmd_<name>` on a mixin in `python/handlers/`. The code is the list; this table says where to look (`git grep "def cmd_" conxa-builder/python`).

| File | What its commands do |
|---|---|
| `session.py` | App health, first-run downloads (`bootstrap`, `deps_*`), Clerk sign-in (§5.2), company AI test, raw start/stop of a recording, file picker and page dialog answers |
| `legal.py` | Terms and privacy acceptance (§5.2) |
| `conversation.py` | Chats, conversation threads, lifecycle reads, confirm cards (`card_action`, `flow_do_action`) (§8.2) |
| `understand_flow.py`, `workflow_flow.py`, `compile_flow.py`, `question_flow.py`, `answer_flow.py`, `test_flow.py`, `approve_flow.py`, `autofix_flow.py` | The build path, step by step: `flow_begin` → sign-in → record → understand → `flow_compile` → `flow_test_run` → `flow_approve`. Approve signs off and submits; there is no publish step. `approve_flow.py` also serves `get_studio_settings` |
| `compile.py` | `compile`, recompiles after an edit |
| `workflows.py`, `publishing.py`, `test_run.py` | Create, rename, regroup, pin, archive, delete, name check, usage and recording status; build and publish the package, its versions and release preview; one test run |
| `workflow_editor.py` | Every Human Edit change: steps, branches, inputs, left-out steps, effects, popup policy and answers, undo/redo, sign-off |
| `copilot.py` | Chat edits proposed as accept/reject changes (§8.1) |
| `groups.py`, `group_sign_in.py` | Groups, their apps and per-app sign-in (§5.3) |
| `my_workflows.py`, `run_chat_flow.py`, `lists_schedules.py` | Running: installed workflows, run chat, lists, schedules, attached files, AI-fix submit, practice install (§14) |
| `cloud_sync.py`, `notifications.py` | Workspace sync, own access and usage, bug reports, the bell |
| `app_graph.py` | App maps (§12.5) |
| `skill_packages.py`, `runs.py` | Compiled workflow documents, metrics, failure evidence |
| `ai_calls.py`, `cloud_calls.py`, `pack_upload.py`, `protocol.py`, `status.py` | No commands: which AI a job uses, calls to the cloud and compile credits, sending a pack to the cloud, errors and events, a workflow's stage |

## 2.2a Two-tab shell

- `GET /me` also returns `can_chat` (runner role, org admin or dashboard admin), `can_build` (builder role or admin) and `build_group_ids` (groups where the person holds `create`), all false/empty when revoked (the admin is always live). The app never works these out itself.
- **Chat tab.** Chat rows in `data/chats/index.json` carry `pinned`, `archived`, `title_locked`, `mode` (`run` = Chat tab, `plan` = the older planning chat; rows without `mode` read as `plan`). `run_chat {message, chat_id?}` saves both turns to `chat:<id>` and names a new chat from its first message. For a `run` chat it then asks the Running AI for a short title (`chat_title` task, only the first message sent, up to 6 words, event `{phase:'chat_title'}`). A renamed chat is never re-titled, and a message answered on the computer asks for no title.
- **Run log.** `my_workflow_run {log_id?}` / `list_step {log_id?}` stream `{phase:'run_log', log_id, line:{step,text,state,ts}}` (`conxa_compile/plain_log.py`: generic words for any step that types, chooses, uploads or reads a value, otherwise the step's card label unless it carries an address, email, long number or internal token; never a typed or read value) and `{phase:'run_detail', log_id, entry:{phase,ms}}` (codes only). `my_workflow_stop {log_id}` asks the engine to cancel that run. The run borrows the host browser view.
- **Approve submits.** `flow_approve` (`handlers/approve_flow.py`) needs a passed test. It signs off, keeps the person's own copy, then submits with the next patch version (`submitted`, `version`, `submit_error`). A failed submit keeps the approval and sets `submit_pending`, which `sync_now` retries; a refusal that needs a new test or a completion check is not retried. There is no separate Publish step; the admin still releases.
- **Bell.** `notification_list`, `notification_mark_read`, `notification_mark_all_read`, push `{phase:'notice'}`; a note's route must match `^/[A-Za-z0-9/_.~%-]*$` (else `/chat`). Notes stay in `shell/notifications.json` (at most 200) and never sync. A run's own message is never in a note. `services/event_outbox.py` collects code-only events and sends them to `POST /api/v1/events` (§17.8).

## 2.3 Data Directory

`~/.conxa/` (dev: `~/.conxa-dev/`), or `CONXA_STUDIO_HOME`. Each signed-in account has its own folder (`services/account_switch.py`), so two people on one computer never see each other's work. Sign-in tokens are kept in the operating system's keyring, not here. If the shell already sets `SKILL_DATA_DIR`, there is no account switching.

```
~/.conxa/
├── active_account.json          which account folder is current
├── deps/                        shared by all accounts (§2.4)
│   ├── chromium/  conxa-runtime/{ver}/  conxa-app/{ver}/
│   └── installed.json  manifest-cache.json
└── accounts/{account key}/      `_signed_out` when nobody is signed in
    ├── data/                    (SKILL_DATA_DIR)
    │   ├── workflows/           {workflow_id}.json; {workflow_id}/ holds thread.jsonl, thread_v{n}.jsonl, question files
    │   ├── skills/              {skill_id}.json; {skill_id}/ holds the edit log and chat-edit sessions
    │   ├── groups/              groups and their apps
    │   ├── auth/builder.json    saved sign-ins, locked on disk; NEVER in build output (§17.9)
    │   ├── sessions/{id}/       recording: events.jsonl, screenshots, video
    │   ├── skill-packs/{workspace_dir_slug}/   what gets published (§9)
    │   ├── app_graphs/          app maps (§12.5)
    │   ├── chats/  shell/       chat history, pins, bell, outbox: never synced (§17.6)
    │   ├── sync/  cache/  backups/recordings/  learned/  skill_pack_meta/  answer_memory.json
    │   └── kv/                  filesystem DB: the durable copy of workflows, skills and groups
    ├── sandbox/                 test runs: .conxa/ and data/
    ├── computer/                installed workflows and Chat runs: .conxa/, data/, lists/, impact.json, run-history.json
    └── output/skill_package/    built packages (§9)
```

Workspace sync never moves video, screenshots, downloads or saved sign-ins: `conxa_core/studio_sync_files.py` lists what may sync (§17.6).

`workspace_dir_slug(workspace_id)` is a character-safety transform, not an identity.

## 2.4 Bootstrap

`services/bootstrap.py::ensure_all()` runs at each start of the installed app (development skips it). It shows the setup screen only when something is missing; otherwise it updates in the background and offers "Restart and update".

1. Fetches `GET /api/v1/updates/deps-manifest` (public) fresh. If the fetch fails, the installed copies are used.
2. Installs Chromium and, at the same time (`ThreadPoolExecutor`), downloads, SHA-256 checks and extracts each outdated part, keeping the previous version as `{ver}.prev`. The app layer is `conxa-app`; the runtime host is `conxa-runtime` + `keytar`. An installed Conxa already carries the host in `resources/host` (`electron/scripts/fetch-host.js`), so it downloads no host and a new host arrives only with a new Conxa. On a Mac it takes the build for its own chip (§19).

Parts already present at the right version are skipped.

## 2.5 Guided tour hint injection

`electron/tour_hint.js` draws a note inside the page only when all hold: run kind is `signin` (auth mode installs no recorder bridge, so nothing is captured), the page host equals the Conxa website host (`CONXA_WEB_ORIGIN`), and a hint is set (`browser_panel.js::_tourAllowed`). Record and test runs never receive it, because hint DOM and clicks would reach the recording video, DOM snapshots and trusted-click events. The practice company at `/practice` is a Cloud frontend route that needs a sign-in but no workspace; its data lives in the browser only.

## 2.6 Practice demos: guided recording and stored answers

Studio never draws into a record run, so the step-by-step guide lives in the practice website itself (`conxa-cloud/frontend/app/practice/_guide.tsx`). `handlers/session.py::cmd_start_recording` adds a `practice_guide=<demo>` cookie (expires in 10 minutes, readable by the page) to the record run's starting state only when the workflow's starting page is one of the four demo start pages (`conxa_compile/practice/replay.py::demo_for`). The page copies it to `sessionStorage` and deletes it, so it never reaches a saved sign-in, a test run or build output. The guide draws a ring and a note in a shadow root (no clicks of its own) and, with window-capture listeners that run before the recorder's, ignores every trusted pointer or key event outside the control it points at. The block never lifts on its own; after 15 s of a missing control the step is marked stuck.

A recording that does exactly the demo's steps gets its model answers from `conxa_compile/practice/replays/<demo>.json`. `replay.begin` runs at two points (`understand_flow.py::_flow_understand`, phase `understand`; `compile.py::cmd_compile`, phase `compile`) and compares `fingerprint(events)` (action, element text, typed value and page path of each person-made event; no times, no ids, no event numbers) with the bundle's. On a match `LLMProxyClient._asked` hands back the next stored reply per task before any request leaves the machine (never for chat tasks), and `video/track_a.py` skips the video upload and does not cache the empty result. The local reply cache (`llm_cache.read_cached`) is bypassed while a demo is captured or replayed, so the stored answers stay in call order.

The recorder numbers events, and Conxa numbers timeline rows, in an order that shifts by chance between two identical recordings (the page-load event lands before or after the next click; a long pause adds a row). Stored replies name steps by those numbers (`r4`, `rec4`, `click:3`, `confirm:rec9`), so each stored entry keeps a `frame`: every object of its request that carried an id, with a signature of what it is (the object minus its ids and minus fields that depend on video, order or pace). `take` renumbers the reply by matching the n-th stored object of each signature to the n-th in this request. Observation rows (a pause, something seen off the page) may be missing on either side; a list entry about one that is gone is dropped. Anything that cannot be lined up (a different set of objects, an id inside a sentence, an id with no new home) returns nothing and the model is asked instead. One slot, one workflow at a time. `CONXA_PRACTICE_CAPTURE=1` saves every reply with its frame to `data/sessions/<id>/practice_capture.json` for building a bundle. A recording also matches when only a drop-down was clicked an extra time or a date box reported several picks (`fingerprint(..., loose=True)`, stored as `fingerprint_loose`; a bundle is matched on either). All four demos have a bundle (`replays/support.json`, `onboarding.json`, `billing.json`, `leave.json`); redo one when a model prompt changes. On an irreversible step inside a table row, the outcome check ("How can we tell it worked?") is asked before the row-lock question, and `editor/patch_gate.py` lets a patch that only adds the outcome check pass before the row is confirmed; publish still refuses an unconfirmed row (`handlers/workflows.py::_require_confirmed_entity_bindings`).

**Sign-in before a demo records.** A record click needs only the group's Google sign-in, except for a practice demo: it needs the practice company's sign-in and never Google (`handlers/session.py::recording_sign_in_needs`), because the practice guide cannot walk a person through a sign-in page.

**Practice demos never cost anything.** A workflow that starts on one of the four demo pages is a demo (`replay.is_demo`; `model_blocked` is true outside a `CONXA_PRACTICE_CAPTURE=1` run). For it: `Backend._install_proxy_router(workflow=...)` installs an `LLMProxyClient(blocked=True)`, which returns a stored answer or `None` and never sends a request (`_asked` and `_post`), so a missing answer is answered by the code's own default; `cmd_compile` reserves, commits and refunds no compile credit and `_flow_understand` makes no entitlement call and uploads no video (`run_track_a(no_video=True)`); the chat harness makes no model call and posts no suggested change (`harness._is_demo_thread`); the test run is a plain dry run; answer memory and the app map neither feed nor learn from it (`compile_flow.py`); the workflow cannot be signed off or published (`practice_workflow`, `cmd_sign_off_workflow`, `cmd_publish_skill_pack`). The guide's cookie is stripped before a recording's session is written back to a saved sign-in (`replay.without_guide_cookie`). The practice company keeps its fake data in the browser tab's `sessionStorage` (`app/practice/_data/store.ts`), so a new recording or test starts from the same data.

**Running a practice workflow.** `conxa_compile/practice/installed.py` puts it in its own folder of the account's runtime home, `skill-packs/practice`: no `sync_endpoint` (sync skips it, and no company sign-in or computer slot is used), `tracking.enabled: false`, and `pack.practice` = the demo and the values Chat fills in (the passing test's inputs). `computer_runtime.installed_workflows` and the engine read it like any pack. `cmd_run_chat` answers a message naming one by code (`run_chat.match_name`, `overrode`, so **Run now** is always the person's press) and never sends a practice name or run to the model, not even for the chat's title; `_audit_run`, popup answers, skipped steps and learned steps send nothing. Staff who only run get the four in `practice/ready/` through `practice_install`, which swaps in the app's own web address and recomputes the manifest checksums. The engine still asks for the `practice` workspace's run policy before a run (no workflow name, no typed value), as a test run does for the local workspace.

**Air-tight guide.** Studio: `TourLayer.tsx` locks a step whether or not its control is measured yet (a transparent full-window blocker until it is), never lifts the lock on its own, blocks Tab and every key outside the target, and offers "Leave the tour" after 15 s of a missing control. `window.conxa.tourLock(true)` (except on Chat steps) tells the main process to run the browser panel locked (`browser_panel.js::setDemoLock`): shortcuts swallowed in `_shortcut`, no context menu, popups denied, and `panel:new-tab`, `panel:navigate`, `panel:close-tab`, `panel:select-tab` refused in `main.js`; a test run's page is never locked. The practice site's guide (`_guide.tsx`) blocks pointer, key, keyup, keypress, beforeinput, drag, drop, select and submit events outside the target, also after the last step. Answers: `ClarifyQuestionCard` greys out every option that is not in the demo's `answers` list (`tourScripts.ts`, `isAllowedAnswer`) and fixes the tick boxes. The tour continues past the test: `cmd_flow_approve` answers a demo with `practice: true` (no sign-off, no release count) and installs the package its test built, so the guide goes on in the real Chat tab; the closing step is a blue pop-up in the tour's colour. The window itself is never locked: minimize, maximize, resize, move and close always work during the tour (`WindowTitleBar.tsx` buttons sit above the blocker).
