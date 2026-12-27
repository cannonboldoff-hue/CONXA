# Sign-ins the testing loop is waiting for

Sign in on the Operations group page of the dev app (recording sign-ins), then press Done. Tick the line and tell Claude.

| Done | Site | Blocks | Seen |
|---|---|---|---|
| [x] | Salesforce | L3, Run 5 break on L3 | 2026-12-26: recording window shows the sign-in page; same day, later: the Operations group page offers "Reconnect" |
| [ ] | OrangeHRM demo | L1, Run 5 break on L1 | 2026-12-27: signed in 2:56 AM, "Session Expired" by 3:40 AM. The demo forgets quickly: sign in only when the tester says it is ready to record |
| [ ] | GitHub | No Pilot Gate case; only the Easy and Medium replay cases | 2026-12-26: the Operations group page offers "Reconnect" |

## 2026-12-27, regression check of `258cf9e8`

- S2 BSE 3/3 pass. L2 HubSpot: 2 runs end clean but NOT checked on the site (HubSpot sign-in expired).
- Sign in to HubSpot under My applications, then check and delete the QA-PG r9a / r9b companies, contacts and deals.
- Waiting on the owner: that sign-in, a fresh OrangeHRM sign-in (L1), the PG-22 decision (L3), and whether another copy uses the dev account (PG-53).
