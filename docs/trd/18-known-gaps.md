# 18. Known Gaps & Tech Debt

Open items only; resolved history is in `Done.md`. The backlog of record is `TODO.md`.

| Gap | Where | Severity | Notes |
|---|---|---|---|
| Delta sync ships every file of a changed skill | `skillpack_update_routes.py::_build_delta` | Low | Per-skill granularity is real; per-file diffing within a skill isn't |
| No CDN/blob storage | `blob_read_write_token` unwired | Low | Base64-in-Postgres is durable; revisit near the 250 MB upload cap or DB limits (TODO.md CLOUD-21) |
| `CONXA_REQUIRED_RUNTIME` default still `>=1.0.0` | `skill_package_builder_output.py` | Medium | Branch, `for_each`, choice, and hand-over handlers ship in tagged app layers; until the floor is raised, a very old runtime silently skips those steps (§12) |
| Cancelled file-picker click with no upload | `step_anchors.py::clean_steps` | Medium | The lone click survives compile; the runtime's `filechooser` listener suppresses the picker, but the step's intent is lost (TODO.md BUILD-13) |
| `failed_step_key` / overlay positions can mis-resolve after reorders | `editor/evidence.py` | Low | Full fix: persist `step_key` into `execution.json` (§8.1) |
| Hand-over not durable across restart; inside `for_each` or a branch it stops the run after the in-call wait instead of pausing | §12.4 | Medium | EXEC-22; no compile guard for hand-over in loops |
| No authoring UI for `try_dismiss`/`wait_for_one_of` options, adding or removing `for_each` body steps, Strict Mode, entity-binding confirmation | Human Edit | Low | PROD-3-UI |
| Analytics retention is read-side only | `app/services/tracking.py` | Low | No write-side prune (CLOUD-4) |
| `GET /workflows/generations` is shadowed by `GET /workflows/{id}` | `app/main.py` router order | Low | CLOUD-12 |
| A few routes skip the revoked-person and employee-email checks | `workflow_routes.py`, `skillpack_update_routes.py` runtime list and revoke | Medium | They call `saas.principal_from_request`, not `deps.current_principal` (§3.4) |
| `beforeunload` dialogs unhandled | recorder + runtime | Low | TODO.md EXEC-25 |
