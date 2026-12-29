# 8. Skill Packaging

**Location:** `conxa-builder/python/conxa_compile/packaging/skill_package_builder.py`

`build_skill_package(workspace_id)` gathers every workflow in the workspace into a data-only package:

```
output/skill_package/{workspace_dir_slug}-skill-package/
├── skill_package.json   workspace_id, display_name, skills[]
├── CLAUDE.md, index.md  rendered from skill_package_templates/skill_package/
├── pack.json            groups, skill_groups, sync/tracking (§5.3.1, §5.4)
└── skills/{group_id|_default}/{skill_slug}/
    ├── execution.json   compiled steps
    ├── recovery.json    recovery blocks + anchors
    ├── inputs.json      input schema
    ├── manifest.json    group_id, unclaimed_hosts, target_url, …
    └── validation.json
```

**Invariant: auth never enters build output.** `skill_package_builder.py` excludes `auth/` and credentials. `handlers/workflows.py` refuses to publish if any `auth.json` is found under the built pack.

There is no per-company installer. A computer gets the one Conxa app, signs in, and downloads its workflows by sync (§5.6).
