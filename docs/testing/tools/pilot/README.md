# Pilot Gate scripts

Dev rehearsal only (owner): a result here is never a gate PASS. Helpers, flags and exit codes are those of `../easy/README.md`; names start with `QA-PG-`, state in `state.json`.

```
node docs/testing/tools/pilot/S1.mjs <cdpPort>              # record, build, test, approve, 1 run, byte-compare
node docs/testing/tools/pilot/S1.mjs <cdpPort> --runs-only  # run the workflow in state.json again
```

`other-app.ps1` is the person's "other app" during a run: it logs every focus steal and mouse move.
