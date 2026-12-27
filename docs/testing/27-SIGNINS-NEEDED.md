# Sign-ins the testing loop is waiting for

Sign in on the Operations group page of the dev app (recording sign-ins), then press Done. Tick the line and tell Claude.

| Done | Site | Blocks | Seen |
|---|---|---|---|
| [x] | Salesforce | L3, Run 5 break on L3 | 2026-12-26: recording window shows the sign-in page; same day, later: the Operations group page offers "Reconnect" |
| [ ] | OrangeHRM demo | L1, Run 5 break on L1 | 2026-12-27: signed in about 9:03, expired by 9:33, after record and build, before the test. The workflow `QA-PG-L1 onboard joiner 20261227a` is built: after a new sign-in, press "Sign in and test again"; no need to record again. Delete employee `QA-PG Asha Rao1227a` (id 0411) then |
| [ ] | GitHub | No Pilot Gate case; only the Easy and Medium replay cases | 2026-12-26: the Operations group page offers "Reconnect" |

## 2026-12-27, regression check of `258cf9e8`

- S2 BSE 3/3 pass. L2 HubSpot 2/2 pass: records checked on the site and deleted after the owner signed in to HubSpot.
- Waiting on the owner: a fresh OrangeHRM sign-in (L1 test and runs only), the PG-22 decision (L3), and whether another copy uses the dev account (PG-53).
