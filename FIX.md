# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Work sent from the Default group now shows on the admin Workflows page — 2026-12-09**
When a team member approved a workflow while it sat in their built-in Default group, the admin had no way to find it: the Workflows page only listed named groups. The Default group now appears there as soon as it holds a workflow, so the admin can open it and release it to a group.
— 2026-12-09

**When an approved workflow can't be sent to the admin, Conxa now says why — 2026-12-09**
If sending an approved workflow to your admin failed, the app only said it would try again later, so nobody could tell what was wrong. The message now includes the reason, and a missing passing test is named as such instead of being reported as a version clash. It helps you see at once why a workflow is not showing for the admin.
— 2026-12-09

**Approved workflows now actually reach the admin — 2026-12-09**
When someone pressed Approve, the app tried to look up the workflow's earlier versions without saying which workflow it meant, so the cloud refused and nothing was sent. The admin therefore saw nothing, and the app only promised to try again later (and would fail the same way). The app now names the workflow, so the approved version arrives in the admin's list straight away.
— 2026-12-09
