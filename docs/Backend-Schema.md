# Backend Schema

Data models, storage and API contracts. This page is the index. Each section is one file in [`docs/schema/`](schema/) and keeps the section number that code comments and other docs use: `Backend-Schema §3.4j` is in `schema/03-skill-package.md`.

The same rules as [`TRD.md`](TRD.md) apply: describe what the code does now, change the section that already covers the subject, never renumber, add no dated addenda.

| § | Section | What is in it |
|---|---|---|
| 1 | [Storage](schema/01-storage.md) | The key-value store, flat files, the scheduler's local store |
| 2 | [Core models](schema/02-core-models.md) | Workflow, group and app, skill pack, usage, reservations |
| 3 | [Skill package](schema/03-skill-package.md) | The compiled workflow: contract and executor fields (§3.0), steps, identity, checks, every step kind, compile report |
| 4 | [Telemetry](schema/04-telemetry.md) | Batches, stored events, policy record, tracking token |
| 5 | [API contracts](schema/05-api-contracts.md) | Publish and release, entitlements, billing, AI proxy, tracking, updates, sync, app commands |
| 6 | [Diagrams](schema/06-diagrams.md) | How the records relate |
| 7 | [KV namespaces](schema/07-kv-namespaces.md) | Every namespace the cloud uses |
| 8 | [File storage](schema/08-file-storage.md) | Folders on the cloud and on a computer |
| 9 | [Multi-tenancy](schema/09-multi-tenancy.md) | How companies are kept apart |
| 10 | [Security](schema/10-security.md) | Data classes, sign-in files, tracking token, start-up checks |
| 11 | [Access and admin](schema/11-access-and-admin.md) | People, groups, computers, audit events, admin endpoints, local shell files |

Every route and who may call it: [`trd/03-cloud.md`](trd/03-cloud.md) §3.2.
