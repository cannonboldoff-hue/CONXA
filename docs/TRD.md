# Technical Reference (TRD)

How Conxa works today: the Conxa app, the cloud and the runtime. This page is the index. Each section is one file in [`docs/trd/`](trd/), and keeps the section number that code comments and other docs use: `TRD §10.5` is in `trd/10-execution.md`.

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
| 7 | [Compilation](trd/07-compilation.md) | Stages, controls, AI use, second opinion, model ledger |
| 8 | [Review, conversation and contracts](trd/08-review-and-contracts.md) | Chat edits, conversation layer, identity capture, package schema, contracts |
| 9 | [Packaging](trd/09-packaging.md) | What a built workflow contains |
| 10 | [Execution](trd/10-execution.md) | Step loop, tabs, waiting, uploads, proof of done, safe actions |
| 11 | [Recovery](trd/11-recovery.md) | Tier A and B, element resolution, popups in the way, drift |
| 12 | [Control-flow steps](trd/12-control-flow.md) | Branches, loops, hand-over (§12.4), popup decisions (§12.4a), app maps, wait/clipboard/call, agent span |
| 13 | [Telemetry](trd/13-telemetry.md) | Events, batches, evidence chain, policy gate |
| 14 | [AI, plans and running work](trd/14-ai-and-running.md) | Router, meters and plans, company AI, audit, asking during a run, chat, lists, AI fixes, failure kinds, 8 GB rule |
| 15 | [Storage](trd/15-storage.md) | Key-value store and file storage |
| 16 | [Security model](trd/16-security-model.md) | Boundary summary (gaps: docs/Security.md) |
| 17 | [Access, approval, sync](trd/17-access-and-sync.md) | People, computers and plans, groups, approval, workspace sync, admin dashboard, sign-in buckets |
| 18 | [Known gaps](trd/18-known-gaps.md) | Open technical debt |
| 19 | [macOS](trd/19-macos.md) | What differs on a Mac |
| 20 | [Deployment](trd/20-deployment.md) | Dev and prod lanes, CI gates, Render, Vercel, releases |

Data models and API contracts: [`Backend-Schema.md`](Backend-Schema.md). User flows: [`App-Flow.md`](App-Flow.md). Screens: [`UI-UX-Brief.md`](UI-UX-Brief.md).
