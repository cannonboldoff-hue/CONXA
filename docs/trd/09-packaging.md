# 9. Skill Packaging

**Location:** `conxa-builder/python/conxa_compile/packaging/` (`skill_package_builder.py`, `skill_package_builder_saved_skill.py`, `skill_package_builder_output.py`).

`build_skill_package(workspace_id, only_workflow_id=None, require_signed_off=True)` turns compiled workflows into data only. The app builds one workflow at a time (`only_workflow_id`), merged into earlier builds, so an unfinished sibling never blocks it. A test build does not need sign-off (testing comes before approving). The build stops if a workflow is not compiled, is not signed off (release builds), is not in an existing group, or if the data used to find an element holds a person's email address.

It writes two things. First, the package folder `<account folder>/output/skill_package/{workspace_dir_slug}-plugin/`:

```
├── skill_package.json        package_format 2, skills[]
├── Claude.md, index.md, .gitignore   rendered from skill_package_templates/skill_package/
├── README.md, LICENSE
└── skills/{skill_slug}/      execution.json, recovery.json, input.json, SKILL.md, visuals/
```

A skill folder may also hold `structural_fingerprint.json`, `environment.json`, `compensation_skill.json` and `app_knowledge.json` (what the app map knows about popups, §12.5).

Second, the form the runtime reads, `data/skill-packs/{workspace_dir_slug}/`, which is what gets published:

```
├── pack.json                 skills, skill_groups, groups (apps and sign-in definitions), required_runtime,
│                             sync_endpoint, tracking (§5.3.1, §5.4)
└── {group slug|_default}/{skill_slug}/
    ├── execution.json        compiled steps
    ├── recovery.json         recovery blocks + anchors
    ├── inputs.json           input schema
    ├── manifest.json         group_id (the raw id), checksum, required_capabilities, unclaimed_hosts, …
    └── visuals/, app_knowledge.json
```

`required_runtime` comes from `CONXA_REQUIRED_RUNTIME` (default `>=1.0.0`).

**Invariant: auth never enters build output.** The builder writes no `auth/auth.json` and no credentials. `handlers/publishing.py::cmd_publish_skill_pack` refuses to publish if any `auth.json` is found under the built pack.

There is no per-company installer. A computer gets the one Conxa app, signs in, and downloads its workflows by sync (§5.6).
