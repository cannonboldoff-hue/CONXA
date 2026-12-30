# Workflow Complexity Map

A way to sort any browser workflow by how hard it is for a browser automation tool to **run**. It is written for any tool, not for one product.

It has 15 levels in five tiers: **E** (Easy), **M** (Medium), **H** (Hard), **D** (Difficult) and **C** (Complex), three levels each. Every level holds three real-world workflows, 45 in total. A separate risk tag (R0–R2) applies to every workflow. The companion file `Recovery-Complexity-Map.md` sorts **breaks** the same way; the letters mean different things there.

Every workflow below runs on a real website that you can use for free, with your own throwaway account, so the map can be tested, not just read. Site details come from general knowledge; confirm each before you rely on it.

## Where Conxa stands today (2026-12-17)

This is the only section about Conxa; the rest of the file is tool-neutral. "Built" means the code exists. "Works in a dev run" means it passed on a real site, with a throwaway account, in about three tries per case. That is **not** a measured success rate: no nightly run has produced a number yet. The case-by-case record is `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`.

| Tier | Built? | What we can do today | What we cannot do yet | Reliable today? |
|---|---|---|---|---|
| **E** | Yes | **Read and download:** a release file from GitHub, a weather table, the daily ECB rate file (saved files byte-identical to a direct download). **Type and choose:** send a public Google Form (after an up-front "Yes, go ahead"), search GitHub and read 10 rows, search Open Library and read 20. **A fixed sequence:** create a GitHub repository with a description, create a GitHub issue with title and body, create a Jira ticket with title, description and label (the typed-then-Enter label now waits for the list). Each run happens once, no duplicates, no AI during the run, and a step that cannot be undone needs typed words as proof, not ticked boxes. | The Jira ticket case, partial on 2026-12-17, passed on retest on 2026-12-18 (EZ-84 fixed). The Shopify draft product was dropped by the owner and replaced by a GitHub issue. A form's Responses tab is not checked. A few steps still read badly in chat (a table named "K results", "today's forecast" for a whole table). | **Not measured.** Dev run of about three tries per case: 14 of 18 Easy cases were run on the final code (13 pass, 1 partial; the partial one passed a retest on 2026-12-18); 4 more passed one pass earlier and were not rerun. Target is 99 in 100. |
| **M** | Mostly | Not tested in this pass. Earlier tests passed on test pages only: a date picker inside a frame, autocomplete picks, late-loading results, infinite scroll, and a 50-row loop with every row checked first. | The Medium cases on real sites (MW1a to MR3c) have not been run. | **Not measured.** Target is 95 in 100. M2 (a row across many pages) is the weakest level. |
| **H** | Partly | H1: optional branches and popups work, a decision popup is never answered on anyone's behalf, and a closed notice now asks the person "every time or only sometimes?" before it becomes optional. H2: a file moving between two sites passed earlier. H3: a hand-over step exists, tested on a stand-in page. | None of the real-site workflows in this file has been run. | **No.** |
| **D** | Barely | D1: shadow DOM and nested frames pass on test pages. D3: a small rename is healed; a larger change stops the run. | D2 is **not built**: a paused run does not survive a restart. No real Salesforce or ServiceNow org has been tried for D1. | **No.** |
| **C** | Not offered | By design: CAPTCHAs and codes go to a person, canvas screens give no element identity, drag-and-drop is unsupported. A narrow agent-driven step exists but refuses scheduled and list runs. | Anything that must beat a CAPTCHA or read a canvas. | **No, and not claimed.** |

**Sign-ins.** GitHub, Salesforce and Jira worked when signed in. GitHub and Salesforce sign-ins were lost three times between sessions, because recording and testing use a different saved session than the "My applications" screen. Pressing "Reconnect" on the group's page fixes it. A new device may ask for a code; that always belongs to the person.

**Basis.** `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`, `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md` (final passes F2 and F3, 2026-12-17), `docs/TRD.md` §14.14, `docs/PRD.md` §8. The planned nightly set of about 50 real workflows is not built, so no level has met its target. Open bugs can only lower these ratings.

## Setting up to test

Create these once, with a throwaway email address and no real data. The "Account" column in each table uses these short names.

| Short name | What to create | Cost |
|---|---|---|
| **None** | No account; a public page | Free |
| **Google** | A throwaway Google account (Forms, Sheets, Calendar, Drive, Gmail, Docs, Analytics demo) | Free |
| **GitHub** | A throwaway GitHub account and an empty test repository. A second account is needed for D2. | Free |
| **SF** | A Salesforce Developer Edition org (developer.salesforce.com/signup) | Free |
| **Jira** | An Atlassian Cloud free site with Jira | Free |
| **HubSpot** | A free HubSpot CRM account | Free |
| **Stripe** | A Stripe account, used in **test mode** only | Free |
| **ServiceNow** | A personal developer instance (developer.servicenow.com); it goes to sleep when idle | Free |
| **Notion** | A free Notion workspace | Free |

Ground rules for every test:

- Use throwaway accounts and fake data only. Never use a real company, customer or payment.
- Stripe stays in test mode, with test card numbers.
- Delete what a test creates when you finish (repositories, tokens, leads, forms, tickets).
- Keep volumes small: tens of rows, not thousands. Read each site's terms of use first.
- **Never try to beat a CAPTCHA, or to get an account flagged or locked.** The C1 tests check that the tool hands over to a person, nothing more.

## The idea behind the ladder

Each level adds exactly **one** new difficulty to the level before it, and keeps all the earlier ones. A task at M2 also needs everything from E1 to M1.

The five tiers follow one thread: **how much of the outcome depends on something the tool does not control.**

| Tier | The outcome depends on | In plain words |
|---|---|---|
| **E** | Nothing outside the page | The page is static and the path never changes |
| **M** | How the page behaves | The page reacts, loads late, and the target depends on data |
| **H** | Other actors in the run | Optional popups, a second site, a person who must step in |
| **D** | The environment | Hidden structure, time, and layouts that change |
| **C** | An opponent, a judgement, or a screen with nothing to read | Beyond what rules and page structure can do |

## The ladder

To place a workflow, find the highest level whose question you must answer "yes" to. That is its level.

| Level | What is new here | The question |
|---|---|---|
| **E1** | Read and download | Is it only reading a page or downloading a file? |
| **E2** | Typing and choosing | Does it type or pick values in a form on one page? |
| **E3** | A fixed sequence | Does it go through several pages of one site, in a fixed order, after a saved sign-in? (Up to about 15 steps.) |
| **M1** | Live widgets | Does the page change as you use it: suggestions as you type, calendars, dropdowns that depend on each other, content that loads late? |
| **M2** | Finding by data | Does the target depend on content: one row in a table, one result in a search, one page out of many, a second tab or a file? |
| **M3** | Repetition | Must the same task run once for every row in a list, with each row's own values, so that one bad row does not spoil the rest? |
| **H1** | Branching | Does the next step depend on what appears: popups that only sometimes show, results that vary, pages that are slow or flaky? |
| **H2** | A second site | Do data or files move between two sites with different sign-ins? |
| **H3** | A person mid-run | Must the run pause for a code, a signature or an approval, and carry on afterwards, in a long chain of 20 or more steps? |
| **D1** | Hidden structure | Is the content buried in frames inside frames, shadow DOM, embedded viewers or native dialogs? |
| **D2** | Time | Does the task span many minutes or hours, waiting for a build, an approval or an email, and must it survive a lost session in between? |
| **D3** | Change | Does the page differ per user or per visit: layouts that vary by account, editors redesigned often, content shaped differently each time? |
| **C1** | An opponent | Does the site try to tell software from a person: CAPTCHA, waiting rooms, bot detection, split-second timing? |
| **C2** | Judgement | Does the right action depend on reading unstructured material and deciding, not on a rule? |
| **C3** | Nothing to read | Is the screen made of pixels (canvas, WebGL, video, a streamed desktop) or does it move faster than a click? |

**C1, C2 and C3 are three kinds of wall, not three steps.** The number is a label, not a ranking.

## The risk tag

Risk is a separate question from difficulty. A workflow at any level gets one tag.

| Tag | Meaning | What a careful tool does |
|---|---|---|
| **R0** | Reads only | Runs |
| **R1** | Saves something that can be undone | Runs; the change can be reversed |
| **R2** | Cannot be undone: file, pay, send, order | A person confirms first |

In this test set every R2 workflow acts only on your own test form or a Stripe test-mode account, so nothing real is at stake. The tag still matters: it is the check that a tool asks first.

Two rules apply at every level:

- Sign-ins, one-time codes and CAPTCHAs belong to the person, never to the tool.
- A tool should not claim a level until it passes that level's tasks, repeatedly, on the real sites.

## The table

### Easy: the page is static

| Level | Workflow | Real website | Account | Risk | Why it sits here |
|---|---|---|---|---|---|
| **E1** | Download the latest release file of a public project | GitHub, a public repository's Releases page | None | R0 | One page, click a link |
| **E1** | Save the 7-day forecast table | US National Weather Service (weather.gov) | None | R0 | One page, read a table |
| **E1** | Download the daily euro exchange-rate file | European Central Bank | None | R0 | One page, one download |
| **E2** | Fill in and send your own feedback form | Google Forms | Google | R2 | Typed fields on one page; a sent response cannot be taken back (delete it from your form afterwards) |
| **E2** | Search repositories by keyword and read the top 10 names and star counts | GitHub search, signed out | None | R0 | One input, read a list |
| **E2** | Search a catalogue by title and read each result's availability | Open Library | None | R0 | One input, read a list |
| **E3** | Create a repository with a README | GitHub | GitHub | R1 | A few pages, saved sign-in; delete it afterwards |
| **E3** | Create a ticket with title, description and label | Jira Cloud (free plan) | Jira | R1 | A few pages; the ticket can be closed |
| **E3** | Create a contact with name, email and job title | HubSpot free account | HubSpot | R1 | A few pages; one record saved |

### Medium: the page reacts, and the target depends on data

| Level | Workflow | Real website | Account | Risk | Why it sits here |
|---|---|---|---|---|---|
| **M1** | Pick two cities and a date and read the cheapest fare | Google Flights | None | R0 | Suggestions as you type, a calendar |
| **M1** | Create an event using the date and time pickers and the guest suggestions (invite nobody) | Google Calendar | Google | R1 | Pickers and suggestions |
| **M1** | Set a date range and dependent filters, then export the report | Google Analytics demo account | Google | R0 | Dropdowns that depend on each other; the demo account is read-only |
| **M2** | Find one issue by title across many pages of a big repository and copy its number | GitHub, a large public repository | None | R0 | Paged results, choose by content |
| **M2** | Find an account in a list, open it in a new tab, copy one field | Salesforce Developer org (its sample accounts) | SF | R0 | List search, then a second tab |
| **M2** | Find the message from one sender in a long inbox and download its attachment | Gmail (seed the inbox with about 100 messages first) | Google | R0 | Search by content, then a file |
| **M3** | Create one issue for every row of a spreadsheet | GitHub, your test repository | GitHub | R1 | One run per row |
| **M3** | Create one lead for every row of a spreadsheet | Salesforce Developer org | SF | R1 | One run per row, each row written once |
| **M3** | Read the star count of every repository in a list | GitHub, public pages | None | R0 | One run per row, read only |

### Hard: other actors enter the run

| Level | Workflow | Real website | Account | Risk | Why it sits here |
|---|---|---|---|---|---|
| **H1** | Sign in (a passkey or device-check screen sometimes appears) and mark all notifications as read | GitHub | GitHub | R1 | A screen that only sometimes appears |
| **H1** | Open the file list (a "try the new feature" or storage popup sometimes appears) and download one file | Google Drive | Google | R0 | Optional popups |
| **H1** | Sign in (a "Verify Your Identity" step or a feature-tour window sometimes appears), open Reports and export one | Salesforce Developer org | SF | R0 | Optional steps and windows |
| **H2** | Copy the open issues of a repository into a spreadsheet | GitHub → Google Sheets | GitHub, Google | R1 | Two sites, data copied across |
| **H2** | Export a report and upload the file to a Drive folder | Salesforce → Google Drive | SF, Google | R1 | Two sites, a file moves between them |
| **H2** | Take an emailed attachment and attach it to a ticket | Gmail → Jira Cloud | Google, Jira | R1 | Two sites, a file plus fields |
| **H3** | Create a personal access token (the site asks for the password or a code mid-run), then revoke it | GitHub | GitHub | R1 | Long chain, a code mid-run. The token is shown once: never record it |
| **H3** | Create a product and a payment link, pay it with a test card, then refund it | Stripe, test mode | Stripe | R2 | Long chain of 20 or more steps; test mode, so no real money moves |
| **H3** | Sign up for a new developer org: fill the form, open the emailed link, set a password and a security question | Salesforce Developer sign-up | None (an inbox you can read) | R1 | Long chain; the person opens the emailed link mid-run |

### Difficult: the environment fights back

| Level | Workflow | Real website | Account | Risk | Why it sits here |
|---|---|---|---|---|---|
| **D1** | Create an opportunity and add product lines | Salesforce Lightning | SF | R1 | Shadow DOM hides fields from plain lookups |
| **D1** | Create an incident and assign it | ServiceNow personal developer instance | ServiceNow | R1 | Deeply nested shadow DOM |
| **D1** | Edit a file in the web editor and commit it | github.dev (GitHub's web editor) | GitHub | R1 | An editor that draws only the lines on screen, inside embedded views |
| **D2** | Open a pull request, wait for the automated checks and a second account's approval, then merge | GitHub (two accounts) | GitHub (two) | R1 | Waits for a machine and a person, then resumes |
| **D2** | Start a build, wait ten minutes or more, then download its output file | GitHub Actions | GitHub | R1 | A long wait; the page must survive it |
| **D2** | Request a full data export, wait for the "ready" email, then download the zip from its link | Salesforce Data Export | SF (and its inbox) | R1 | Waits for an email, then resumes |
| **D3** | Read the population from the info box of any city | Wikipedia | None | R0 | The layout differs from article to article |
| **D3** | Create a database page with properties and a saved view | Notion | Notion | R1 | An editor redesigned often; differs by plan |
| **D3** | Share a document by link with "anyone with the link can view" | Google Docs and Drive | Google | R1 | The share dialog is redesigned often and differs by account type. Use a throwaway document |

### Complex: beyond what rules and page structure can do

These are the workflows that today's browser agents and automation tools do not complete reliably. That is a claim to test, not a measurement: run each one repeatedly against the tools you compare, and keep the numbers.

| Level | Workflow | Real website | Account | Risk | Why it defeats software |
|---|---|---|---|---|---|
| **C1** | Submit the demo form after the "I'm not a robot" check | Google reCAPTCHA v2 demo page | None | R0 | A CAPTCHA built to stop software. The test is a clean hand-over to the person, not beating it |
| **C1** | Submit the demo form behind the hCaptcha check | hCaptcha demo page | None | R0 | Same: image puzzles, hand over |
| **C1** | Pass the managed challenge on the demo page | Cloudflare Turnstile demo page | None | R0 | Bot scoring, a challenge that can appear at random, hand over |
| **C2** | Read a pull request's changes, decide to approve or request changes, and write the review (seed five pull requests first) | GitHub, your test repository | GitHub | R1 | Each pull request needs judgement, not a rule |
| **C2** | Read each unread email and decide whether to label it, archive it or draft a reply (draft only, never send) | Gmail | Google | R1 | Unstructured text, a decision for each message |
| **C2** | Read each new lead's description and set its status | Salesforce Developer org | SF | R1 | Free text decides the outcome |
| **C3** | Edit cells, drag a formula down and format a range through the screen | Google Sheets | Google | R1 | The grid is painted on a canvas; there are no buttons to find |
| **C3** | Draw a flowchart with named boxes and arrows | Excalidraw | None | R1 | A drawing canvas; nothing in the page names what is drawn. Nothing is saved unless you export |
| **C3** | Read the travel time and route name between two places | Google Maps | None | R0 | A WebGL map; the answer is drawn, not written. Test only; do not scale it |

## What a tool needs at each tier

| Tier | What the tool needs |
|---|---|
| **E** | Navigate, click, type, download, keep a saved sign-in |
| **M** | Wait for live pages, handle widgets, find targets by their content, loop over a list safely, handle tabs and files |
| **H** | Handle things that sometimes appear, move data between sites, pause for a person and resume, and never act irreversibly without a yes |
| **D** | See through frames and shadow DOM, keep state across long waits, tolerate layouts that differ |
| **C** | Hand over to a person at CAPTCHAs and queues, reason over documents, or read the screen as an image |
