# Technical Reference (TRD)

How Conxa works today: the Conxa app, the cloud and the runtime. This page is the index. Each section is one file in [`docs/trd/`](trd/), and keeps the section number that code comments and other docs use: `TRD §9.5` is in `trd/09-execution.md`.

**Rules for this reference**
- It says what the code does now. History lives in git, `Done.md` and `docs/archive/`.
- Change the section that already covers the subject. Do not add dated addenda at the end.
- Never renumber a section: code comments cite the numbers.
- Something removed from the product is removed here in the same change.

| § | Section | What is in it |
|---|---|---|
| 1 | [System overview](trd/01-overview.md) | What runs where; names used here |
| 2 | [The Conxa app](trd/02-build-studio.md) | Window, screens' backend, commands, data folders, first-run downloads, tour and practice demos |
| 3 | [Conxa Cloud](trd/03-cloud.md) | Every API route and who may call it, middleware, billing |
| 4 | [Runtime](trd/04-runtime.md) | Engine process, tools, start-up, disk layout, concurrency, browser pane, scheduler |
| 5 | [Sign-in and distribution](trd/05-auth-and-distribution.md) | Clerk login, groups and app sign-ins, tokens, publish and release, sync, self-update |
| 6 | [Recording](trd/06-recording.md) | Capture, navigation, iframes, tabs, evidence, pause |
| 7 | [Compilation](trd/07-compilation.md) | Stages, controls, AI use, second opinion, chat edits, conversation layer, contracts |
| 8 | [Packaging](trd/08-packaging.md) | What a built workflow contains |
| 9 | [Execution](trd/09-execution.md) | Step loop, tabs, waiting, uploads, proof of done, safe actions |
| 10 | [Recovery](trd/10-recovery.md) | Tier A and B, element resolution, popups in the way, drift |
| 11 | [Control-flow steps](trd/11-control-flow.md) | Branches, loops, hand-over (§11.4), popup decisions (§11.4a), app maps, wait/clipboard/call, agent span |
| 12 | [Telemetry](trd/12-telemetry.md) | Events, batches, evidence chain, policy gate |
| 13 | [AI, plans and running work](trd/13-ai-and-running.md) | Router, meters and plans, company AI, audit, asking during a run, chat, lists, AI fixes, failure kinds, 8 GB rule |
| 14 | [Storage](trd/14-storage.md) | Key-value store and file storage |
| 15 | [Security model](trd/15-security-model.md) | Boundary summary (gaps: docs/Security.md) |
| 16 | [Access, approval, sync](trd/16-access-and-sync.md) | People, computers and plans, groups, approval, workspace sync, admin dashboard, sign-in buckets |
| 17 | [Known gaps](trd/17-known-gaps.md) | Open technical debt |
| 18 | [macOS](trd/18-macos.md) | What differs on a Mac |
| 19 | [Deployment](trd/19-deployment.md) | Dev and prod lanes, CI gates, Render, Vercel, releases |

Data models and API contracts: [`Backend-Schema.md`](Backend-Schema.md). User flows: [`App-Flow.md`](App-Flow.md). Screens: [`UI-UX-Brief.md`](UI-UX-Brief.md).
