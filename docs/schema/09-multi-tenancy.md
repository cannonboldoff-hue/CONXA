# 9. Multi-Tenancy Design

- **Workspace** = Clerk organization (`org_id`) or personal (`personal_{user_id}`). `workspace_id` is the only identity key; the folder and URL name is derived from it and is never owned separately.
- **One workspace has one skill pack.** Every stored row names its `workspace_id`, and a write is accepted only for the caller's own workspace (`deps.own_workspace_slug`).
- **Dashboard reads** filter by `visible_workspace_ids_for(principal)`.
- **People and groups** decide who may build and who may run inside a workspace (`docs/TRD.md` §17). The admin role exists only on the website.
- **Computers** sign in as a person, so what a computer downloads follows that person's groups.
- **Not possible today:** sharing a workflow with another workspace, and moving a workspace's work to another one.
- Local dev uses one synthetic workspace.
