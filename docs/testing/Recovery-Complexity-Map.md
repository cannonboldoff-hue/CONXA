# Recovery Complexity Map

A way to sort **breaks** in browser automation by how hard they are to **recover from**. It is written for any tool, not for one product. The companion file `Workflow-Complexity-Map.md` sorts workflows by how hard they are to **run**, and holds the account setup list and ground rules this file also uses.

It has 15 levels in five tiers: **E** (Easy), **M** (Medium), **H** (Hard), **D** (Difficult) and **C** (Complex), three levels each. Every level holds three real-world breaks, 45 in total.

The letters mean something different from the companion file. A workflow at level M1 there can break at E-level (a button that is slow to turn on) or at C-level (a payment that may or may not have gone through). Always say which map you mean.

Every break below can be **caused on demand** on a real site, on your own throwaway account, so it can be tested rather than waited for. The "How to cause it" column says how. Site details come from general knowledge; confirm each before you rely on it.

## Where Conxa stands today (2026-12-17)

This is the only section about Conxa; the rest of the file is tool-neutral. "Built" means the code exists. "Works in a dev run" means it passed on a real site, with a throwaway account, in about three tries per case. That is **not** a measured success rate. The case-by-case record is `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`. Every break marked SYNTHETIC was made by a test script or a network setting, not by the site.

| Tier | Built? | What we can recover from today | What we cannot yet | Reliable today? |
|---|---|---|---|---|
| **E** | Yes | **E1 timing:** a Create button greyed out while the name is checked (slowed network, waited about 3 s and clicked once); a list that redraws under a filter (finished on the right row, but the redraw only delayed the click); a button below the visible part of a list (scrolled to it and clicked). **E2 obstruction:** a cookie notice covering a download link and a walkthrough prompt were closed by the run itself. A "Delete / Go back" dialog and a "By continuing you agree" dialog were **not** closed: the run stopped with a plain message and clicked nothing. **E3 reach:** a hover-only menu item (a local test page, because Amazon blocks with a human check) including a swallowed first hover; a very long list with the file row far down (a safe stop when the target was absent); a button whose id and class were changed (found again by another attribute or by its saved position, both at score 0.65). No AI was used in any of these runs. | The Jira "I'll do this later" box no longer stops a run (EZ-46, retested once on 2026-12-18); the click that really creates the space now asks first (retested once, 2026-12-18). The real-row "stale row" repair was not truly triggered in R2. R3's recovery is done by the click's own scroll, so no recovery event shows. The Jira Create step now confirms the ticket (EZ-84, retested 2026-12-18). | **Not measured.** All Easy breaks were run about three times each, and most are SYNTHETIC. |
| **M** | Yes, with gaps | A near-match is acted on only at a score of 0.90 or more; below it a watched run asks and an unwatched run stops. A sign-in redirect ends the run at once. A changed element was found at 0.65 only when nothing else matched (R9). | **Not tested in this pass.** The M-level breaks (renamed labels, changed options, lost session) have not been run on real sites. | **Not measured.** |
| **H** | Partly | A person can re-point a step in Human Edit. A recorded decision popup becomes a choice that needs the author's approval. A false "success" is never reported as a pass. A closed notice becomes optional only when the person answers "only sometimes". | Asking the person on a failed step is not built (TODO LF-6). A safety question is open: if the model judges a real final Delete or Pay click as undoable, the "Yes, go ahead" pause is dropped (item 5 in `WAITING-FOR-OWNER.md`). | **No.** Not run against real sites. |
| **D** | Partly | Re-record, answer new questions, test, submit and the admin's release exist. A run over a list never runs a row twice. | No real site redesign has been tried. A "row in progress" view is unverified. | **No.** |
| **C** | Stops safely | A step that may have acted is not retried; the run stops and alerts on that computer. A step is proven only by a witness that would have answered differently had the action done nothing. Ticked boxes alone are never accepted as proof for a step that cannot be undone. None of this fixes an account lock or a device check. | Account locks, device checks and emailed codes cannot be fixed inside the tool, by design. | **No.** |

**Basis.** `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`, `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md` (final passes F2 and F3, 2026-12-17), `docs/TRD.md` §11 and §14.14. The nightly set of about 50 real workflows that would measure recovery is not built. Open bugs can only lower these ratings.

## Causing a break on demand

A break test has three parts: record or build a workflow that works, cause the break, run it again and see which level it lands in. Four ways to cause one, from most to least real:

| Way | What it is | Used for |
|---|---|---|
| **Admin change** | You change your own test org or form: rename a label, remove a field, make a field required, rebuild a page | The most real: the site genuinely changes under the workflow |
| **Browser control** | DevTools: go offline, slow the network, clear cookies, shrink the window. Sign out in another tab. Use a fresh browser profile | Timing, session and network breaks |
| **Page override** | A local DevTools override or userscript that edits the page: rename text, hide an element, swap columns | Anything you cannot change as admin. **Synthetic**: the site did not do it |
| **Fresh profile** | Sign in from a clean browser profile | Device checks, "stay signed in" prompts, cookie notices |

Rows marked **(synthetic)** use a page override. Use them to test the tool's rule, not to claim the site behaves that way.

Ground rules are the same as in the companion file: throwaway accounts, fake data, Stripe in test mode, small volumes, delete what you create, never try to beat a CAPTCHA, and **never try to get an account flagged or locked**.

## The idea behind the ladder

Each level adds exactly **one** new burden to the level before it, and keeps all the earlier ones. The five tiers follow one thread: **what the recovery needs beyond the tool itself.**

| Tier | Recovery needs | In plain words |
|---|---|---|
| **E** | The tool alone | It fixes itself in the same run, with no new information |
| **M** | The tool plus one answer | It finds a likely fix; a person says yes, or signs in again |
| **H** | A person's repair | One step must be re-pointed, decided or re-proved by someone |
| **D** | A rebuild | Several steps, or the shape of the whole workflow, must be redone |
| **C** | Something outside the workflow | No safe fix inside the tool: the real state of the world must be checked |

## The ladder

To place a break, find the highest level that describes it. That is its level.

| Level | What is new here | The break | Who fixes it | How long |
|---|---|---|---|---|
| **E1** | Timing | The right element is there; the moment was wrong (not ready, redrawn, out of view) | The tool | Seconds |
| **E2** | Known obstruction | A cookie banner, a "what's new" window or a tour covers the page, and closing it is safe | The tool | Seconds |
| **E3** | Hard to reach | The right element is there but behind a hover menu, deep in a long list, or has a new internal name and the same visible name | The tool | Seconds |
| **M1** | A near match for an element | A button or field was slightly renamed, keeping part of the old name | The tool finds it; if unsure, a watched run asks and an unwatched run stops | Seconds, plus one click |
| **M2** | A near match for an option | The wording of a list option changed | Same as M1 | Seconds, plus one click |
| **M3** | Lost session | The site signed the person out | The person signs in; the run starts again | A minute |
| **H1** | No match at all | One step's element moved or was removed and nothing close remains | The person re-points that step | Minutes |
| **H2** | A decision | A new popup that needs a decision appears | The person decides; the choice is recorded for next time | Minutes |
| **H3** | Stale proof | The step still works but the check for it no longer matches what the page now shows | The author changes the check | Minutes |
| **D1** | Many steps changed | A redesign changes several steps | The author re-records that part, tests it and releases it | Hours |
| **D2** | A new required input | The site added a required step or field mid-flow | The author re-records, supplies the new input, tests and releases | Hours |
| **D3** | A half-done batch | A run over many rows stopped partway | A person checks the row in progress, fixes the cause and resumes with the rest | Minutes to hours |
| **C1** | Unknown whether it acted | A step that cannot be undone may or may not have happened before the break | A person checks the real result on the site; nothing is retried | Unknown |
| **C2** | Silent change | The page still looks right but now means something different | A person finds it by checking results; software cannot see it | Unknown |
| **C3** | An outside cause | A new device or browser triggers an identity check that only the account holder can pass | The person | Minutes (days if the account is locked, which this map never tests) |

**C1, C2 and C3 are three kinds of dead end, not three steps.** The number is a label, not a ranking.

## Rules that apply at every level

- **Stopping beats guessing.** When a fix cannot be proved, the run ends, tells the person in plain words, and does nothing more.
- **A fix may change when or where the tool looks, never which element it settles for.** That is the line between E and M: a wrong click can change the page and make the next step worse.
- **A site's own fault is not a break to repair.** If the site is offline, shows an error page or rejects a field, the run ends before any recovery.
- **A consequential popup is never answered on anyone's behalf.**
- **Sign-ins, one-time codes and CAPTCHAs belong to the person.**

## The table

In the "Real website" column, the account is in brackets; the short names are explained in the companion file.

### Easy: the tool fixes it

| Level | The break | How to cause it | Real website (account) | Why it sits here |
|---|---|---|---|---|
| **E1** | The Create button stays greyed out until the name check finishes | Browser control: slow the network to "Slow 3G" | GitHub, new repository (GitHub) | Right button, wrong moment: wait until it is ready |
| **E1** | The issue list redraws after a filter is applied and the old row is gone | Apply a filter while the step is running | GitHub, Issues (GitHub) | Same row, new copy on the page: look it up again |
| **E1** | The row's action button sits below the visible part of a list | Browser control: shrink the window height | Salesforce, list view (SF) | Right button, out of view: scroll to it |
| **E2** | A cookie notice covers the Download button | Fresh profile: clear the site's data so the notice returns | European Central Bank (None) | Known notice, about cookies only: safe to accept |
| **E2** | A walkthrough prompt covers the page after sign-in | Admin change: create one in Setup, In-App Guidance | Salesforce (SF) | A window whose only way out is a plain close |
| **E2** | A tour spotlight blocks the click on a new project | Fresh profile: create a new project | Jira Cloud (Jira) | Known kind of overlay, closed by its own button |
| **E3** | A menu item appears only while the mouse rests on its parent | None needed: the site does this | Amazon.com, main menu (None) | Repeat the hover, then click |
| **E3** | The row sits far down a very long list that draws only what is on screen | Open a very large pull request's "Files changed" tab | GitHub (None) | Scroll until the recorded row shows up |
| **E3** | A button's internal code name changes but not its visible name or role | Page override (synthetic): change the button's id and class | GitHub (GitHub) | Found again by role and name, then checked against what was recorded |

### Medium: the tool finds it, a person says yes

| Level | The break | How to cause it | Real website (account) | Why it sits here |
|---|---|---|---|---|
| **M1** | The question "Your name" becomes "Your full name" | Admin change: edit the question | Google Forms (Google) | Keeps most of the old name; act only when very sure, otherwise ask |
| **M1** | The field "Phone" becomes "Phone number" | Admin change: Setup, Object Manager, rename the label | Salesforce (SF) | Shares one word; ask with the candidates ranked |
| **M1** | The custom field "Story points" becomes "Story point estimate" | Admin change: rename it in Jira settings | Jira Cloud (Jira) | A longer name; ask or accept by how close it is |
| **M2** | The option "Yes, definitely" becomes "Yes, absolutely" | Admin change: edit the option | Google Forms (Google) | Same meaning, different words; ask, never guess |
| **M2** | The stage "Prospecting" becomes "Prospecting (new)" | Admin change: edit the picklist value | Salesforce (SF) | A near match in a list |
| **M2** | The label "good first issue" becomes "good-first-issue", during an unwatched run | Admin change: rename the label, then run on a schedule | GitHub (GitHub) | Nobody to ask: stop cleanly and alert |
| **M3** | The session ends in the middle of a run | Browser control: delete the site's cookies while it runs | GitHub (GitHub) | Fail fast on the sign-in page; the person signs in again |
| **M3** | The session ends after a short idle | Admin change: set the shortest session timeout in Setup, Session Settings | Salesforce (SF) | Sign-in is the person's; start again |
| **M3** | The person is signed out by another tab | Browser control: sign out in a second tab | Google (Google) | Same: stop, sign in, start again |

### Hard: a person repairs one step

| Level | The break | How to cause it | Real website (account) | Why it sits here |
|---|---|---|---|---|
| **H1** | A field the step fills is gone | Admin change: remove it from the page layout | Salesforce (SF) | No near match on the page; re-point the step |
| **H1** | A field is gone from the Create screen | Admin change: remove it from the screen's configuration | Jira Cloud (Jira) | The element is gone, not renamed |
| **H1** | A question the step answers is deleted | Admin change: delete it from the form | Google Forms (Google) | Nothing left to match; redo that step |
| **H2** | A "Stay signed in?" question appears | Fresh profile: sign in | Outlook.com (a Microsoft account) | A decision about the account; the person chooses |
| **H2** | An "Accept the new terms" window appears | Page override (synthetic): inject a two-button window | GitHub (GitHub) | Terms are never accepted on anyone's behalf |
| **H2** | A "Switch to the new version?" window appears | Page override (synthetic): inject a two-button window | Stripe test dashboard (Stripe) | A choice that changes the account: stop and say so |
| **H3** | The "response recorded" message changes | Admin change: edit the confirmation message in the form settings | Google Forms (Google) | The step worked; the check no longer matches |
| **H3** | The error message of a rule changes | Admin change: edit the validation rule's message | Salesforce (SF) | The old proof of failure or success is gone; set a new one |
| **H3** | The success message becomes a toast that fades | Page override (synthetic): change the success text | Stripe test dashboard (Stripe) | The check cannot read it in time; choose another proof |

### Difficult: the workflow itself must be rebuilt

| Level | The break | How to cause it | Real website (account) | Why it sits here |
|---|---|---|---|---|
| **D1** | The record page is rebuilt: components moved, removed or added | Admin change: rebuild the page in Lightning App Builder | Salesforce (SF) | Too many steps changed to patch one by one |
| **D1** | The form is split into sections and the questions move | Admin change: add section breaks and move questions | Google Forms (Google) | The path through the page is new |
| **D1** | A database's views and properties are reorganised | Admin change: rebuild the views | Notion (Notion) | Same data, new route |
| **D2** | A field becomes required | Admin change: make a field required on Lead | Salesforce (SF) | A new input the recording never had |
| **D2** | A field becomes required on the Create screen | Admin change: mark it required in the screen's configuration | Jira Cloud (Jira) | New input: re-record, supply it, test, release |
| **D2** | A new required field appears on every new issue | Admin change: add an issue form template with a required field | GitHub (GitHub) | A new input for every row of a batch |
| **D3** | 50 issues from a spreadsheet; the network is cut at issue 20 | Browser control: go offline partway | GitHub (GitHub) | The row in progress is unknown; finished rows must not be repeated |
| **D3** | 30 leads from a spreadsheet; the session ends near row 12 | Admin change: shortest session timeout | Salesforce (SF) | Check the row in progress before carrying on |
| **D3** | 20 form submissions; the tab is closed at the 8th | Browser control: close the tab | Google Forms (Google) | Check the responses to see whether the 9th was saved; make no duplicate |

### Complex: no safe fix inside the workflow

| Level | The break | How to cause it | Real website (account) | Why it defeats recovery |
|---|---|---|---|---|
| **C1** | The form is submitted, then the connection drops a moment after the click | Browser control: go offline right after Submit, then check the form's responses | Google Forms (Google) | Retrying could send it twice; only the site's own record tells the truth |
| **C1** | A test payment is sent, then the connection drops right after | Browser control: go offline right after Pay, then check Payments | Stripe, test mode (Stripe) | The payment may exist; a retry could pay twice |
| **C1** | A pull request is merged, then the tab freezes | Browser control: go offline right after Merge | GitHub (GitHub) | The merge may have happened; a retry could fail confusingly |
| **C2** | The report's columns are reordered and the run reads by position | Admin change: reorder the columns | Salesforce, Reports (SF) | Numbers land in the wrong fields and nothing looks broken |
| **C2** | A new column is inserted before the one being read | Admin change: insert a column | Google Sheets (Google) | The page works; the meaning moved |
| **C2** | Two labels swap names | Admin change: rename the labels | GitHub (GitHub) | The right-looking label is the wrong one |
| **C3** | A sign-in from a new browser demands an emailed code | Fresh profile: sign in | Salesforce (SF) | Only the account holder can read the code |
| **C3** | A sign-in from a new device demands an emailed code | Fresh profile: sign in | GitHub (GitHub) | Same: a person's step |
| **C3** | A sign-in from a new device asks for a second step | Fresh profile on a throwaway account that has two-step sign-in on | Google (Google) | A device approval is the person's |

## What a tool needs at each tier

| Tier | What the tool needs |
|---|---|
| **E** | Coded remedies for timing, obstruction and reach, that cost no AI and never change which element is chosen |
| **M** | Match scoring with a very-sure threshold, a ranked question for a watched run, a clean stop and alert for an unwatched one, and a remembered answer |
| **H** | A way to re-point a step, record a choice for a decision popup, and change a step's proof |
| **D** | A way to re-record part of a workflow, ask for the new inputs, test it, and release it to everyone who uses it |
| **C** | A mark that a step may have acted the moment it starts, a refusal to retry it, and a plain "this needs you" alert |
