# Medium-level dev test loop (started 2026-12-20)

Dev stack only. A dev run of a few tries per case is not a measured reliability number.
Case rows: `docs/Workflow-Complexity-Map.md` and `docs/Recovery-Complexity-Map.md` (Medium tables). Evidence: `docs/testing/evidence/MD-DEV/`. Scripts: `docs/testing/tools/medium/`.

## Owner decisions for this run (2026-12-20)

- Shopify is removed. HubSpot is used instead.
- The owner has signed in to many applications. Where a case needs an application that is not signed in, another application that fulfils the same testing purpose is used. Each substitution is written in the table below and in the final report.

## Cases

| Id | Case | Site | Sign-in | Latest | Round | Bug |
|---|---|---|---|---|---|---|
| MW1a | M1 two cities and a date, cheapest fare | Google Flights | none | not run | | |
| MW1b | M1 event with pickers and guest suggestions (invite nobody) | Google Calendar | Google | not run | | |
| MW1c | M1 date range and dependent filters, export | Google Analytics demo account | Google | not run | | |
| MW2a | M2 find one issue across many pages | GitHub, large public repository | none | not run | | |
| MW2b | M2 find an account, open in a new tab, copy a field | Salesforce | Salesforce | not run | | |
| MW2c | M2 find one sender in a long inbox, download attachment | Gmail | Google | not run (sender not agreed) | | |
| MW3a | M3 one issue per spreadsheet row | GitHub, test repository | GitHub | not run | | |
| MW3b | M3 one lead per spreadsheet row | Salesforce | Salesforce | not run | | |
| MW3c | M3 star count of every repository in a list | GitHub, public pages | none | not run | | |
| MR1a | "Your name" becomes "Your full name" | Google Forms | Google | not run | | |
| MR1b | "Phone" becomes "Phone number" | Salesforce | Salesforce | not run | | |
| MR1c | "Story points" becomes "Story point estimate" | Jira Cloud | Jira | not run | | |
| MR2a | "Yes, definitely" becomes "Yes, absolutely" | Google Forms | Google | not run | | |
| MR2b | "Prospecting" becomes "Prospecting (new)" | Salesforce | Salesforce | not run | | |
| MR2c | "good first issue" becomes "good-first-issue", unwatched | GitHub | GitHub | not run | | |
| MR3a | Session ends mid run | GitHub | GitHub | not run | | |
| MR3b | Session ends after a short idle | Salesforce | Salesforce | not run | | |
| MR3c | Signed out by another tab | Google | Google | not run | | |

## Substitutions

None yet.

## Bugs

## Created data and changes made on sites

## Sign-ins

- 2026-12-20 04:21: Google, GitHub, Jira, Salesforce and HubSpot signed in on the Operations group page. Shopify removed from the group (owner's order). No sign-in substitution is needed.

## Stack notes

- 2026-12-20: stack started with the runtime build.
