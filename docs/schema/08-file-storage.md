# 8. File Storage Map

## The Conxa app

`~/.conxa/accounts/{account key}/data/`. The tree is in `docs/TRD.md` §2.3.

## Conxa Cloud (Render)

```
data/  (SKILL_DATA_DIR on Render, or cloud blob storage)
└── skill-packs/{company}/
    ├── pack.json
    └── {group_id}/                ← workflow's group_id, or "_default" (§2.2)
        └── {skill_slug}/
            ├── execution.json
            ├── recovery.json
            ├── inputs.json
            └── manifest.json
```

Packs published before groups existed keep their workflows directly under `{company}/`; `_build_delta()` falls back to that layout.

## Runtime (each computer)

The versioned folders and the saved sign-ins are in `docs/TRD.md` §4.5.
