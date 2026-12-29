# 17. Known Gaps & Tech Debt

Open items only; resolved history is in `Done.md`. The backlog of record is `TODO.md`.

| Gap | Where | Severity | Notes |
|---|---|---|---|
| Delta sync ships every file of a changed skill | `skillpack_update_routes.py::_build_delta` | Low | Per-skill granularity is real; per-file diffing within a skill isn't |
| No CDN/blob storage | `blob_read_write_token` unwired | Low | Base64-in-Postgres is durable; revisit near the 250 MB upload cap or DB limits |
| `CONXA_REQUIRED_RUNTIME` default still `>=1.0.0` | `skill_package_builder_output.py` | Medium | Branch, `for_each`, choice, and hand-over handlers now ship in tagged app layers; until the floor is raised, a very old runtime silently skips those steps (§11) |
| Cancelled file-picker click with no upload | `step_anchors.py::clean_steps` | Medium | The lone click survives compile; the runtime's `filechooser` listener suppresses the picker, but the step's intent is lost (TODO.md BUILD-13) |
| `failed_step_key` / overlay positions can mis-resolve after reorders | `editor/evidence.py` | Low | Full fix: persist `step_key` into `execution.json` (§7.4) |
| Some `page.evaluate()` calls bypass `page_eval.js` | `runtime/app/` | Medium | TODO.md EXEC-29 follow-up |
| Hand-over not durable across restart; inside `for_each` or a branch it stops the run after the in-call wait instead of pausing | §11.4 | Medium | EXEC-22; no compile guard for hand-over in loops |
| No authoring UI for `try_dismiss`/`wait_for_one_of` options, `for_each` bodies, Strict Mode, entity-binding confirmation | Human Edit | Low | PROD-3-UI |
| Analytics retention is read-side only | `app/services/tracking.py` | Low | No write-side prune |
| Concurrency cap is flat | `run_registry.js` | Low | RT-3-CAP-SIZING |
| `beforeunload` dialogs unhandled | recorder + runtime | Low | TODO.md |
