# Sign-ins the testing loop is waiting for

Sign in on the Operations group page of the dev app (recording sign-ins), then press Done. Tick the line and tell Claude.

| Done | Site | Blocks | Seen |
|---|---|---|---|
| [x] | Salesforce | L3, Run 5 break on L3 | 2026-12-26: recording window shows the sign-in page; same day, later: the Operations group page offers "Reconnect" |
| [x] | OrangeHRM demo | L1, Run 5 break on L1 | 2026-12-27 10:33: signed in and used. L1 now stops on its own faults (PG-59, PG-60); no sign-in needed until they are fixed |
| [ ] | GitHub | No Pilot Gate case; only the Easy and Medium replay cases | 2026-12-26: the Operations group page offers "Reconnect" |

## 2026-12-27, regression check of `258cf9e8`

- S2 BSE 3/3 pass. L2 HubSpot 2/2 pass: records checked on the site and deleted after the owner signed in to HubSpot.
- Waiting on the owner: the PG-22 decision (L3), and whether another copy uses the dev account (PG-53).
