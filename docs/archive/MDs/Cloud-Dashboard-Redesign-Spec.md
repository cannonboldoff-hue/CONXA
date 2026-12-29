# Conxa Cloud Dashboard Redesign — admin dashboard, sidebar, settings pop-up, fixes, access

**Status:** proposal, 2026-12-06. Nothing here is built.
**Comes from:** `docs/archive/design/Positioning-Local-First.md` (self-healing is honest and measured, AI fixes go through the admin), `docs/archive/design/Conxa-Shell-Redesign-Spec.md` (the app's footer, Settings dialog and bell, which the cloud now copies), `docs/PRD.md` (the admin decides; non-technical people first, technical people can go deeper).

This document has two parts, kept apart on purpose.

- **Part A — UI/UX.** What the admin sees and does. Plain words only.
- **Part B — Technical.** What changes underneath, mapped to code that exists today.

Words used: **admin** = the company's one admin, the only person who uses this site. **Fleet** = every workflow on every computer in the company. **Fix** = a repaired version of a workflow, made when a run broke and the person let an AI finish it (`Positioning-Local-First.md` §11). **Rule heal** = a small break that Conxa's own coded rules fixed during the run, with no AI and no person (§7).

---

# Part A — UI/UX

## A.1 The one idea

The admin opens the dashboard and gets two layers, and a clear door to the third:

1. **Glance (two seconds):** "Is my fleet healthy?" One sentence and four numbers.
2. **Act (ten seconds):** "What needs me now?" A short list of cards. A broken workflow that has a fix shows three plain answers (what broke, why, how it was fixed) and one button to deploy the fix, after one confirmation.
3. **Dive (when curious) lives in Workflows, not on the dashboard.** The admin opens **Workflows**, picks a **group** (who can use it is shown on that page), then picks a **workflow**, and lands on one clean page with everything about that workflow and everything that can be done with it (A.7). **Impact**, the time and money Conxa saved, is its own page in the sidebar (A.12).

A non-technical admin can stop after layer 2 and never be lost. A technical admin goes into a workflow and, behind "Details", sees step numbers, versions and the exact steps a fix changed.

## A.2 What goes away

| Today | Why it goes |
|---|---|
| Sidebar bottom group "Manage" with four buttons (People, Usage, Billing, Settings) plus Report a bug | Replaced by the account button at the bottom left, like the app (A.3) |
| Organisation switcher and the round profile picture at the top right | Not needed. One company, one admin. Sign out lives in Settings → Account (A.4) |
| Settings **page** with cards for Workspace, Access & Security, Administration links, Computers, Workspace access, AI | Too much repeated. The "Administration" links repeat the sidebar. "Computers" repeats Fleet. It becomes a pop-up with tabs (A.4) |
| People page | Replaced by the Approvals form (A.6) and the access side panel in Workflows (A.7) |
| Dashboard tabs Overview / Workflows / Self-healing / Impact | The dashboard is one page with two layers. Self-healing is now the fix cards plus the Fleet page (A.5, A.8). The per-workflow table moves into Workflows (A.7). Impact becomes its own page in the sidebar (A.12) |
| Separate Usage page and Billing page | One page, "Usage & billing" (A.9) |
| The "tiers of recovery" and "healed by an AI agent" charts | Not how healing works any more. See A.5.4 |

## A.3 The sidebar

Top to bottom. Same dark style as today, same collapse-to-icons button.

| Position | Item | One line of what it is for |
|---|---|---|
| 1 | **Dashboard** | Fleet health and what needs me |
| 2 | **Workflows** | Groups, who can use each group, every workflow and what can be done with it |
| 3 | **Approvals** | Add a new person and give them access, as a short form |
| 4 | **Fleet** | Fixes waiting to deploy, their history, and the computers |
| 5 | **Impact** | How much time and money Conxa has saved |
| 6 | **Audit** | Who built or ran what, and when (kept: the owner did not ask to remove it) |
| 7 | **Usage & billing** | One page for both |
| — | *(space)* | |
| 8 | **Report a bug** | Sits just above the footer |
| 9 | **Account button** | Footer, bottom left (below) |

Small badges: a number on **Dashboard** is not shown (the bell does that job). A number on **Workflows** counts workflows waiting for release. A number on **Fleet** counts fixes waiting to deploy.

**The account button (footer).** Copy of the app's footer button (`conxa-builder/.../shell/Sidebar.tsx`): a round badge with the person's initials, their name, and under it the company name. Clicking it opens the **Settings pop-up** (A.4). It replaces the "Manage" group, the organisation switcher and the profile picture. Terms and Privacy links move into Settings → About. In the collapsed sidebar only the badge shows.

## A.4 The Settings pop-up

One click on the account button opens a centred dialog, the same shape as the app's `SettingsDialog`: a narrow tab list on the left, the chosen tab's content on the right, a close button, `Esc` closes. The page behind stays where it was. No page navigation.

| Tab | What is in it | Notes |
|---|---|---|
| **Account** | Your name and email, the company name and your role, **Sign out** | If the person belongs to more than one company, a "Switch company" row appears here. Otherwise it does not exist |
| **Company** | Company name, the admin's contact details | Workspace slug and workspace ID sit behind a "Details" line, for technical people and support |
| **AI** | Whose AI is used for building, and separately for running and chat (company's own, or Conxa's) | Same choices as today's "Whose AI your company uses"; wording unchanged where it already says it well |
| **Alerts** | Email me when a scheduled run stops; share the shape (never the content) of failures so Conxa can write new rules | Both switches exist today (`/ai-settings/alerts`); they were buried |
| **About** | Version, Terms, Privacy, support contact | What to quote when writing to support |

Removed from Settings completely: the Computers list (it is Fleet → Computers), Administration links, the Authentication / Session verification rows (technical noise; one "Signed in as…" line stays in Account).

Deep links: `?settings=ai` opens the pop-up on that tab, so a message elsewhere ("Choose your AI") can take the admin straight there.

## A.5 The Dashboard

### A.5.1 Header on every page

Top right of **every** page, and only these two: the **bell** and the **refresh** button. Left of them, a page may add its own control (the dashboard and workflow pages add the time range: 7 / 30 / 90 days). Nothing else sits there: no company switcher, no profile picture.

- **Bell:** same as today's admin bell (`NotificationBell`), with the number of unread. Opens a list, newest first, one plain sentence each, click to go to the place. "Mark all as read" at the top.
- **Refresh:** reloads what is on the current page, not only the dashboard. The icon turns while it loads; "Updated just now" appears in small text beside it and counts up ("2 min ago").

### A.5.2 Layer 1 — the fleet at a glance

A wide band at the top, no chart needed to read it:

> **All good.** 1,184 of 1,206 runs this week worked. 3 computers are offline.

The first word is one of three states, with a colour and an icon (never colour alone):

| State | Plain meaning | Rule (computed on the server) |
|---|---|---|
| **All good** | Nothing needs you and runs are working | No attention items, success at or above target |
| **Needs you** | Something is waiting for a decision | One or more attention items |
| **Trouble** | Runs are failing right now | A workflow is failing with no fix waiting, or success below the floor |

Under the sentence, four quiet numbers: **Runs**, **Worked**, **Needed a person** (stopped and waiting for an answer), **Failed**. Each has a tiny trend line against the previous period. A fifth line, "Computers online: 12 of 15", opens Fleet → Computers.

We never write "100% reliable". The numbers are the numbers.

### A.5.3 Layer 2 — what needs your attention

A list of cards, most urgent first, under the heading **Needs you** with a count. If the list is empty: "Nothing needs you right now." and the card collapses to one line.

Card types, in order of urgency:

1. **A workflow broke and a fix is waiting.** The main card (below).
2. **A workflow is failing and no fix exists yet.** "Download GST returns failed 4 times today. Nobody has fixed it yet." Button: "See what happened".
3. **A run has waited for a person for over an hour** (decision, sign-in, tie). Names the workflow, group and person; never the page's own text. Button: "See the run".
4. **A workflow is waiting for release** (an author approved it). Button: "Release…".
5. **A saved sign-in expired** on a group's app (so the next run will stop). Button: "See which".

**The fix card — what the admin sees** (the heart of this redesign):

```
  Download GST returns                              GST Team · 2 hours ago
  ------------------------------------------------------------------------
  What broke     Step 7, "Click Download", stopped. The button could not
                 be found on the page.
  Why            The website moved or renamed the button. This is a
                 change on their side, not on yours.
  How it was     An AI finished the run for Ravi, with his OK, and
  fixed          repaired step 7 to use the new button. It changed 1 step.
  ------------------------------------------------------------------------
  Worked on the same step since the fix: 1 of 1 run.
  [ Deploy fix to 8 computers ]   [ See what changed ]   [ Not now ]
```

- **What broke / Why / How it was fixed** are three short plain sentences. They are built by code from a failure type and the step's name (B.3), never written live by an AI, and they never hold page text or typed values.
- **Deploy fix** opens a small confirmation (not a browser alert): "Send this fix to the 8 computers in GST Team? It goes out the next time each computer syncs, and you can undo it from Fleet." Buttons: **Yes, deploy** and **Cancel**. After yes the card changes to "Deployed. 8 computers will pick it up at their next sync" with an **Undo** link for a short while, then it moves to Fleet → History.
- **See what changed** opens the technical layer: the step numbers, the step before and after, the version numbers, which AI model. This is where technical people dig. Default view never shows it.
- **Not now** hides the card for a day and leaves it in Fleet → Waiting. It never rejects. A separate **Reject** sits behind "See what changed".
- **Every fix waits for the admin.** There is no option to let fixes go live without asking. A fix never reaches a computer until the admin clicks **Deploy fix** and confirms.

### A.5.4 Where the dive went

The dashboard ends after the fix and attention cards. There is no per-workflow table, no Impact and no chart wall on it. Under the cards sits one quiet line: "Want one workflow's numbers? Open Workflows." Every card's **See the run** and **See what changed** links go to the workflow's own page (A.7.3).

## A.6 Approvals — adding a person, as a form

Approvals is now one job: **bring a new person in, with exactly the access you decide, after you confirm.** A short three-step form, one question group per step, a progress line at the top ("Step 2 of 3"). No page jumps.

1. **Who.** First name, last name, email. Inline check on the email (shape, and the rule in A.11.3).
2. **What they can do.** Two dropdowns, both **None** at first (A.6.1).
3. **Check and confirm.** A sentence in plain words, then one button.

> **Priya Shah** (priya@firm.in) will be able to **run** workflows in **GST Team** and **build** workflows in **GST Team**. Priya will see the Chat and Builder tabs in Conxa. We will email Priya an invitation.
> [ Back ]  [ **Confirm and send invitation** ]

If Build is None, the sentence says "Priya will not see the Builder tab." If Run and Build are both None, the confirm button stays off with the hint "Choose at least one group to run or build." The sentence in step 3 is the audit text too.

After confirming: a calm success screen with the invitation status, **Add another person** and **Undo invitation**.

Under the form, two quiet lists the admin can ignore until needed:

- **Waiting to join**: people invited who have not signed in yet, with **Resend** and **Cancel invitation**.
- **Everyone with access**: a compact, searchable list (name, what they run, what they build, last seen). Click a person to change their two dropdowns (then a confirmation) or **Remove from company** (confirmation). This is the smallest replacement for the old People page, because a person's overall access has to be reachable from somewhere. If the owner wants even this gone, it can move to Fleet → Computers; see O-3.

### A.6.1 How access is chosen: two dropdowns

There are no seats and no tick boxes. A person's access is two dropdowns, side by side on wide screens and stacked on narrow ones:

| Dropdown | Shows when closed | What it controls |
|---|---|---|
| **Run workflows** | **None** (muted) by default, otherwise the group names ("GST Team, TDS Team") or "3 groups" | Which groups' released workflows land on this person's computer, and the **Chat** tab in Conxa |
| **Build workflows** | **None** (muted) by default, otherwise the group names | Which groups this person may record and edit workflows in, and the **Builder** tab in Conxa |

How a dropdown works:

- Opening it shows **None** at the top, then a search box, then the groups, each with a round check that fills in. The admin can pick **several groups**. Picking a group clears **None**; picking **None** clears the groups. It is a plain, quiet list, not a form of boxes.
- Under each dropdown, one line says what it means in plain words. Run: "None means no workflows on their computer and no Chat tab." Build: "None means the Builder tab stays hidden in Conxa for them."
- **Build includes run.** A person who builds in a group must also be able to run it, to test what they make. Choosing a group under Build adds it to Run automatically, shown there with a small "also builds" note that cannot be removed while Build has it.
- A person with **Run = None and Build = None** gets no access at all; the form refuses it.
- If the admin has no groups yet, the dropdown shows "No groups yet" with a **Create a group** link.
- Motion: 150 ms ease to open and close; no bounce. Respect "reduce motion".
- Keyboard: Tab to the field, Enter or Space opens, arrows move, Space toggles a group, Esc closes, focus ring in the existing cyan. Screen readers hear "Build workflows, none selected, 3 groups available".
- Anything that **removes** access is a confirm step with a plain sentence, never a single click.

The same dropdowns are used when editing a person later and when **Give access** is pressed in the group's sidebar (A.7.2).

## A.7 Workflows — group, then workflow, then everything

Workflows is the one place to go deep. Three levels, each a full page with a breadcrumb at the top ("Workflows / GST Team / Download GST returns"). Clicking is the only navigation; nothing is hidden behind a hover.

### A.7.1 Level 1 — Groups (`/workflows`)

A grid of **group cards**, roomy, one per group: the group's name, how many workflows and people it has, and one status word with a dot (**Healthy**, **Needs you** with a count, **Failing**). A search field above. Empty: "No groups yet. Add a person in Approvals and give them a group."

### A.7.2 Level 2 — One group (`/workflows/<group>`)

Access is decided **per group**, so the people live here, on the right. The page has two columns: the group's workflows on the left, **Who can use this group** on the right.

```
  Workflows / GST Team
  GST Team            ● Needs you (1)
  12 workflows · 6 people
  ------------------------------------------------------   |  Who can use GST Team
  Search ______________   All statuses v         7d 30d 90d |  6 people
  Workflow        Status   Runs  Worked  Person  Failed  Last run |  (R) Ravi    Runs           ⋯
  Download GST..  Failing   84    79      2       3      2 h ago  |  (P) Priya   Runs, builds   ⋯
  File TDS...     Healthy   41    41      0       0      1 d ago  |  (A) Anil    Runs           ⋯
  ...                                                      |  [ + Give access ]
```

**Left, the workflow list,** one row each:

| Column | Meaning |
|---|---|
| Workflow | name, with a quiet tag if it is **Waiting for release** or has a **Fix waiting** |
| Status | Healthy, Slipping, Failing (icon and word) |
| Runs | in the chosen range |
| Worked / Needed a person / Failed | three small counts, each a link to those runs |
| Last run | "2 h ago" |

Search, sort by any column, status filter. The whole row is the click target.

**Right sidebar, Who can use this group** (always visible on desktop, a fixed 320 px column with a soft tint, not a bordered box):

- Each person: initials, name, a small tag (**Runs** or **Runs, builds**), and when they last ran something here. A **⋯** menu on each row holds **Let them build here** or **Stop them building here**, and **Remove from this group**.
- **Remove from this group** reads: "Priya will lose every GST Team workflow from her computer the next time it syncs. Her access to other groups does not change. This is recorded in the audit log." Buttons **Remove** and **Cancel**. It is the only way to take a group's workflows away from someone, because access is per group.
- **Give access** adds an existing person with two plain choices, **Runs** or **Runs and builds** (the same meaning as the two dropdowns in A.6.1), then a confirmation sentence. Under it a link: "Someone new? Add them in Approvals."
- Builders appear with **Runs, builds** because building a group includes running it.
- On a narrow screen the sidebar becomes a **People** button in the header that opens it as a sheet.

The same sidebar component is the only place a group's access is edited from Workflows; Approvals changes a person across all groups.

### A.7.3 Level 3 — One workflow (`/workflows/<group>/<workflow>`)

One page that holds everything about the workflow and every action on it. It is a calm single column with a comfortable reading width; there is no access sidebar here, because access belongs to the group (A.7.2).

```
  Workflows / GST Team / Download GST returns
  Download GST returns   (v1.4)   ● Failing                [ Review fix ]  [ ⋯ ]
  Released to GST Team (6 people) · last run 2 hours ago · 8 computers on this version
  ---------------------------------------------------------------------------
  Overview   Runs   Steps   Versions & fixes   Settings                7d 30d 90d
  ---------------------------------------------------------------------------

   Runs 84        Worked 79        Needed a person 2        Failed 3
   ____ success trend, one quiet line ____

   Needs you
   [ the fix card: what broke · why · how fixed ]

   How it is doing (plain words, "?" for detail)
   ...
```

**Header.** Name, version chip, status word with icon. One **primary action that changes with the situation:** **Release…** if a version is waiting, **Review fix** if a fix is waiting, otherwise nothing (no button just to fill space). The **⋯ menu** holds the rest: Roll back, Archive, Copy workflow ID (technical).

**Five tabs** (a thin underline tab bar; the first is open):

| Tab | What it shows | What can be done here |
|---|---|---|
| **Overview** | Four big numbers (Runs, Worked, Needed a person, Failed) with a quiet trend; the "Needs you" card if there is one (the same fix card as the dashboard); the five honest numbers in plain words (A.7.4); the weakest step in one sentence; the last five runs | Deploy fix, open a run, open the weak step |
| **Runs** | Every run in the range, newest first: when, who, from which computer, result in plain words. Filter by result, person, trigger (by hand, chat, schedule, list) | Open a run (existing run detail: the plain step-by-step log) |
| **Steps** | The workflow's steps in order, each with its plain name and how often it fails; the weak link is highlighted. Behind **Details**: step number, what the step does, recovery notes | Open a step's failure history |
| **Versions & fixes** | A timeline, newest first: each version with who made it, when, and where it came from (recorded, edited, AI fix). A fix shows its three plain sentences. Behind **See what changed**: the technical step diff | **Release…**, **Deploy fix**, **Reject**, **Roll back**, each with a confirmation sentence |
| **Settings** | Archive. **Details**: workflow ID, release notes, step count, the audit lines for this workflow | Archive |

The subline "Released to GST Team (6 people)" links to the group page, where access is managed.

**Beautiful and clean, in practice:**

- **Space does the work.** Sections are separated by white space and a single hairline, not boxes inside boxes. One level of card at most (the fix card). No dense grids.
- **Numbers lead.** Four large, tabular numbers at the top of Overview; labels small and quiet beneath. Words beside every chart ("Success has been steady this week").
- **One accent.** Cyan only for the one primary action and the focus ring. Status uses icon plus word plus a muted tone, never colour alone. Red only for failing and for removing access.
- **Motion is small and fast.** Tab change fades over 150 ms; a confirmation draws in; the group sidebar never jumps. Respects "reduce motion".
- **Every state is designed:** loading shows the page's shape (skeleton), a workflow with no runs says so and suggests running it, an error says what failed and offers Retry.
- **Technical depth sits behind "Details".** Step numbers, IDs, hashes and raw diffs are never in the default view.

### A.7.4 The five honest numbers (Overview tab)

In plain words, each with a "?" for the technical definition (`Positioning-Local-First.md` §9):

1. Worked while the website did not change
2. **Wrong actions** (must read zero; anything else turns red and becomes a card on the dashboard)
3. Time from "it broke" to "it was fixed"
4. How often an AI fix held on the next run
5. Which kinds of change were healed by rules, by an AI, or needed a person (always by kind, never one number)

## A.8 Fleet

Fleet is where fixes are deployed and remembered. Three tabs:

| Tab | Content |
|---|---|
| **Waiting** (default) | The same fix cards as the dashboard, same wording, same **Deploy fix** with confirmation. A bulk bar appears when several are ticked: "Deploy 3 fixes". Includes workflows waiting for release |
| **History** | Everything that happened to fixes, newest first: when, workflow, what broke (plain), who allowed the AI, who deployed, version before and after, and **Undo** (roll back) where it is still possible. Filter by workflow, group, outcome (deployed, rejected, rolled back, auto-deployed). Under it, plain numbers: fixes this period, how many held, how many were rolled back |
| **Computers** | Today's Fleet list: each computer, who is signed in, version, last seen, online or not, **Sign out this computer**. Moved here, removed from Settings |

An empty Waiting tab says "No fixes waiting. When a workflow breaks and someone lets an AI repair it, the fix appears here."

## A.9 Usage & billing — one page

One page with a top strip and two sections, no tabs to hunt through:

1. **This period** (strip): plan name, renewal date, the meters (AI use, builds, **computers**) as calm bars with a sentence ("12 of 15 computers in use. Renews 1 January"). There are no builder seats; the number of computers is the limit.
2. **Usage:** the existing breakdown (by person, by group, by workflow, by app) as one switchable table.
3. **Billing:** current plan, change plan, payment method, invoices (existing Cashfree flow). The destructive or costly buttons ask for confirmation.

Anchors in the page title area ("Usage", "Billing") scroll to the section.

## A.10 Wording and feel (for non-technical people)

- **Plain by default.** "The button could not be found" not "selector resolution failed". "Step 7" always paired with the step's own name. No step IDs, hashes, stack traces or internal names unless **Details** is open.
- **Depth is one click behind, never gone.** Every card, row and number has a "Details" or "See what changed" that shows the technical view.
- **One question per screen area, one obvious button.** The primary button is the cyan accent; destructive buttons are never cyan.
- **Confirm in sentences,** naming the person, workflow and number of computers. No browser pop-ups.
- **Calm.** No auto-playing motion except a spinner while loading and a short draw-in on confirmation. Light touch of glow only for the live status dot.
- **Every state designed:** loading (skeleton shapes, not spinners alone), empty (one sentence and the next step), error (what failed, what the admin can do, a Retry), offline.
- **Accessible:** all text at least 4.5:1 contrast on the dark background; state never by colour alone; targets 44 px or more; works at 1280 px and down to a phone width (the sidebar becomes the existing sheet).

## A.11 Signing up and signing in

Two doors, two kinds of people. **Admins** use the cloud website (and also Conxa). **Employees** use only Conxa. One email is one or the other, never both.

### A.11.1 Admin signs up on the cloud website

1. **Account.** The existing sign-up: email and password, or **Continue with Google**.
2. **A mandatory form, "Tell us about your company".** Shown straight after the account step. It cannot be skipped, and no sidebar or dashboard is reachable until it is complete. Progress reads "Step 2 of 2".

| Field | Rule |
|---|---|
| **Company name** | Required. It becomes the organisation and workspace name everywhere (sidebar footer, emails, the app) |
| **First name**, **Last name** | Required |
| **Email** | Filled in from step 1 and read-only (it is the sign-in email) |
| **Phone number** | Required. A country code dropdown (India +91 first) and the number. Checked for a plausible shape; not verified by code in this version (O-12) |
| **Position in the company** | Required dropdown: Owner or partner, Director, Finance or accounts head, Manager, IT or operations, Other. **Other** opens a text field |

One button, **Create my company**. Errors appear under the field in plain words ("Please add your company name"). If the person closes the tab half-way and comes back, they land on the same form with what they typed kept. After success they land on the dashboard.

### A.11.2 Admin and employee sign in to Conxa (the app)

The first screen after installing Conxa, for admins and employees alike, is a **sign-in screen that looks and reads like the cloud's**:

```
              [ Conxa logo ]
          Sign in to Conxa
   Email      [ name@company.com        ]
   Password   [ ••••••••     ] (show)
              [        Sign in         ]
   ---------------- or ----------------
              [ G  Continue with Google ]
   Forgot password?
   New here? Your admin sends you an invitation by email.
```

- There is **no "Create account" button** in the app. An employee's account is made by the invitation email from their admin (A.6): a link to set a password, or they use Google with the same email. An admin makes theirs on the website (A.11.1).
- **Google** opens the person's browser for a moment (Google does not allow its sign-in inside another app's window), then returns to Conxa by itself. A small line says so.
- After sign-in, Conxa checks what this person may use. **Run = None** hides the Chat tab. **Build = None** hides the Builder tab and the tab switch, so they never see a Builder they cannot use, and the cloud refuses Builder actions from them anyway. With neither: "You do not have access yet. Ask your admin to give you access." with **Check again** and **Sign out**.
- A sign-in with an email that has no invitation and is not an admin says: "This email has not been given access to Conxa. Ask your admin to invite you." It does not say whether an account exists.
- Plain errors for wrong password, no internet, and "your admin removed your access".

### A.11.3 The email rule

| This email is… | Cloud website (sign in or sign up) | Conxa app |
|---|---|---|
| **A company admin** (signed up on the website) | Allowed | Allowed. They sign in as themselves (O-9 says what they can use) |
| **An employee** (an admin invited them or gave them access) | **Blocked** | Allowed, with the access the admin gave |
| **Not known to Conxa** | Sign-up allowed; the person becomes an admin of a new company | Blocked: not invited |

When a blocked employee email tries the cloud website, after they prove it is theirs (password or Google), they see a calm page, not an error:

> **This email is already used as a Conxa employee.** The cloud dashboard is only for company admins. To sign in here, please use a different email address.
> [ Use a different email ]  [ Go to Conxa download ]

The other direction: when an admin invites an email that already runs its own Conxa company, the form says "This email already runs its own Conxa company. Ask them to use a different email, or invite another address." Removing an employee frees their email: it can then be used to sign up on the website.

## A.12 Impact — what Conxa has saved you

A sidebar item and its own page. It answers one question for the owner and the partners: **"Is this worth what we pay?"** Calm, big, readable, built to be looked at, not studied.

```
  Impact                                            7d  30d  90d      (bell) (refresh)
  ----------------------------------------------------------------------------------
   In the last 30 days Conxa saved your team

        212 hours            ₹ 4,25,000
        of work done         at ₹ 2,000 an hour

   1,184 runs worked · 3.2 hours a day on average
   ____ saved per month, one quiet line ____
  ----------------------------------------------------------------------------------
   Where it came from           By group     By workflow
   GST Team       ████████████   118 h   ₹ 2,36,000
   TDS Team       ███████         64 h   ₹ 1,28,000
   ...
  ----------------------------------------------------------------------------------
   How we worked this out: runs that worked × the minutes the task took by hand
   × your hourly rate (₹ 2,000).                            [ Change the numbers ]
```

- **Two hero numbers:** hours saved and money saved, in the company's currency (India first, rupees; the currency already comes from the saved assumptions). Large, tabular, with a one-line plain sentence under them. A small line "1,184 runs worked" and a monthly trend line.
- **Where it came from:** a switch between **By group** (default) and **By workflow**, as quiet bars with hours and money. A workflow row opens its workflow page (A.7.3).
- **How it was worked out,** always visible in one plain sentence, with **Change the numbers** (hourly rate; admin only). Technical people open **Details** to see the minutes by hand for each workflow and the formula.
- **Honest by construction.** Only runs that worked count. A run that stopped, failed or needed a person counts for nothing until it finishes. A workflow with no minutes-by-hand figure is listed under "Add the minutes to include these" and **excluded** from the totals, never guessed. The wording says "estimated from your numbers", never a promise.
- Time range: 7 / 30 / 90 days, like the rest. Empty state: "No finished runs yet. Once your team runs a workflow, the hours saved appear here."
- Nothing here is a chart wall. At most the hero numbers, one trend line and one breakdown.

---

# Part B — Technical

## B.1 Where each piece lives today, and what happens to it

Frontend paths are under `conxa-cloud/frontend/`.

| Concern | Today | Change |
|---|---|---|
| Sidebar, Manage group, collapse | `src/components/layout/AppChrome.tsx` (`operateNavGroup`, `manageNavGroup`, mobile sheet) | One nav list in the order of A.3. Delete `manageNavGroup`. Add the footer account button that opens `SettingsDialog`. Remove `OrganizationSwitcher`, `UserButton` and the mobile top bar copies |
| Top-right controls | `src/components/layout/AccountControls.tsx` (bell, org switcher, user button), rendered by `PageHeader.tsx` | Replace with `HeaderTools` = `NotificationBell` + `RefreshButton`. `PageHeader` renders it. Delete `AccountControls.tsx` |
| Refresh | `DashboardShell.tsx::RefreshButton` (only `tracking*` keys) | Move to `components/layout/RefreshButton.tsx`: `queryClient.invalidateQueries()` for active queries (or a prop to scope), spinner from `useIsFetching()`, "Updated … ago" from the newest `dataUpdatedAt` |
| Dashboard sub-tabs, range | `src/dashboard/DashboardShell.tsx` (`TABS`, `RangePicker`) | Remove `TABS` and `SubNav`. Keep `RangePicker` (`useRange`), shared with the workflow pages. No Impact entry |
| Overview, healing, impact, workflows pages | `src/dashboard/OverviewPage.tsx`, `HealingPage.tsx`, `ImpactPage.tsx`, `WorkflowsPage.tsx`, `WorkflowDetailPage.tsx`, `RunDetailPage.tsx`, `sections/*` | New `OverviewPage` = fleet band + attention cards only. Delete `HealingPage.tsx` (its useful parts become the five numbers on the workflow Overview tab). `WorkflowsPage.tsx` becomes the workflow list on the group page (A.7.2). `WorkflowDetailPage.tsx` is rebuilt as the five-tab single-column page (A.7.3). `RunDetailPage.tsx` moves under the workflow route. `ImpactPage.tsx` becomes the standalone Impact page (A.12), route `/impact` |
| Settings page | `src/SettingsPage.tsx`, route `app/(protected)/settings/page.tsx` | Split into `src/settings/SettingsDialog.tsx` + `AccountTab`, `CompanyTab`, `AiTab`, `AlertsTab`, `AboutTab`. Reuse `AiPanel`, `WorkspaceAccessSettings` bodies. Route `/settings` redirects to `/dashboard?settings=account` |
| People | `src/PeoplePage.tsx`, routes `/people`, `/team` | Delete page. Invite logic moves into the Approvals form. `/people` and `/team` redirect to `/approvals` |
| Approvals | `src/ApprovalsPage.tsx` (groups and versions waiting) | Rewrite as the three-step form plus "Waiting to join" and "Everyone with access". The old release content moves to Workflows (panel) and Fleet → Waiting |
| Workflows | `src/SkillPackagesPage.tsx` (groups), `GroupPage.tsx`, `WorkflowReleasePage.tsx`, routes under `/packages` | Three routed pages: `GroupsPage`, `GroupPage` (workflow list on the left and the right-hand `GroupAccessSidebar`), and the workflow page (reuse `WorkflowReleasePage`'s release and rollback code in the Versions & fixes tab). Keep `/packages/...` as redirects |
| Fleet | `src/FleetPage.tsx` (computers) | Three tabs: Waiting, History, Computers. The old list becomes the Computers tab |
| Usage, billing | `src/UsagePage.tsx`, `src/BillingPage.tsx`, routes `/usage`, `/billing` | New `UsageBillingPage` (route `/usage`). `/billing` redirects to `/usage#billing` |
| Report a bug | `src/ReportBugPage.tsx`, `/report-bug` | Unchanged, moved in the sidebar only |
| Bell | `NotificationBell.tsx`, `src/api/noticesApi.ts`, `GET /notifications` | Unchanged apart from where it renders |
| Permission controls | raw `<input type="checkbox">` in `PeoplePage.tsx`, `SettingsPage.tsx`, `WorkflowReleasePage.tsx` | New `components/admin/access-select.tsx` (the two group dropdowns, A.6.1) and a plain `components/ui/switch.tsx` for the two Alerts switches. No raw checkbox left in admin pages |

New UI building blocks, all in `components/ui/` or `components/admin/`: `Dialog` (exists), `Sheet` (exists, used for the right panel on desktop), `ConfirmSheet` (a sentence plus two buttons, replaces `alert-dialog` use for routine confirms), `FixCard`, `StatusBand`, `Stepper`, `AccessSelect`, `Switch`, `Skeleton` (exists).

Design tokens: reuse the app shell's dark tokens already in `AppChrome` (`#0a0c0f` background, `#0d0f12` panels, `white/8` borders, cyan focus ring) and `DESIGN.md` signal cyan for the single primary action per screen. Read `DESIGN.md` and `PRODUCT.md` before building; note both were written for the marketing site, so the admin app borrows the colours and type, not the marketing layouts.

## B.2 Route map

| New | Replaces |
|---|---|
| `/dashboard` | `/dashboard`, `/dashboard/workflows`, `/dashboard/healing` (the last two redirect to `/workflows` and `/dashboard`) |
| `/workflows` | `/packages` (groups) |
| `/workflows/[group]` | `/packages/groups/[groupId]` |
| `/workflows/[group]/[workflow]` (`?tab=overview\|runs\|steps\|versions\|settings`) | `/packages/groups/[groupId]/workflows/[skillSlug]`, `/dashboard/workflows/[company]/[slug]` |
| `/workflows/[group]/[workflow]/runs/[runId]` | `/dashboard/runs/[company]/[runId]` |
| `/impact` | `/dashboard/impact` (redirects) |
| `/approvals` | `/approvals` (new content), `/people`, `/team` |
| `/fleet` | `/fleet` (three tabs, `?tab=waiting\|history\|computers`) |
| `/audit` | unchanged |
| `/usage` | `/usage`, `/billing` |
| `/report-bug` | unchanged |
| settings pop-up, `?settings=<tab>` on any page | `/settings` |

## B.3 What broke, why, how it was fixed (the fix card data)

**Today.** `POST /api/v1/{ver}/ai-fixes` (`api/ai_fix_routes.py`) stores a version with `origin: "ai_fix"` and `ai_fix: {ai_source, model, first_step, last_step, base_version, allowed_by}`, a release note "Fixed by AI at step N", and an admin notice `ai_fix_waiting` linking to `/approvals`. It does **not** record what failed or why, so the card cannot answer "what broke" and "why".

**Add to the request and the stored `ai_fix` record** (all codes and counts, nothing from the page):

| Field | Meaning |
|---|---|
| `failure.type` | One code from the failure list below |
| `failure.step_index` | The step that failed (zero-based, same indexing as `first_step`) |
| `failure.run_id` | The run that hit it (so the card links to the run) |
| `failure.at` | Time it failed |
| `failure.trigger` | `manual`, `chat`, `scheduled`, `list` |

The failure list comes from `Positioning-Local-First.md` §10 and the runtime's own codes: `element_moved`, `element_renamed`, `popup_appeared`, `page_slow`, `sign_in_expired`, `layout_changed`, `wrong_tab`, `download_missing`, `option_not_found`, `site_problem` (offline, 4xx/5xx; no fix is offered, A.5.3 card 2 applies). The computer sends the code it already has from `run.js`; **no page text, label, address or value is sent** (same limit as `tracker.js::reportFields`).

**Words are made by code, not by a model.** A new `services/failure_words.py` maps `failure.type` to three templates: *what broke* ("Step {n}, “{step_name}”, stopped. {what_failed}."), *why* (one sentence per type, saying whether it is the website's change or something else), *how fixed* (built from `first_step`, `last_step`, `model`, `allowed_by`). `{step_name}` is the step's own title taken from the released snapshot the cloud already holds (`read_release_snapshot`), which is the workflow's built output, not run data. This follows "No AI while a task runs" and "never a typed value".

**The step diff for "See what changed"** reuses `GET /{ver}/releases/{version}/diff` (`release_routes.py:238`). Add the plain-language rendering on top; keep the raw diff behind Details.

**"Worked on the same step since the fix"** is computed from tracking events after `released_at` for that workflow and step range; for a waiting (not yet deployed) fix it is the fix author's own next run, if any, otherwise omitted.

## B.4 Fleet health and the attention list

New admin-only endpoints (`require_admin`, never usable by a token with a `client_id`):

| Endpoint | Returns |
|---|---|
| `GET /api/v1/dashboard/fleet?range=` | `state` (`all_good` \| `needs_you` \| `trouble`), `runs`, `worked`, `needed_person`, `failed`, previous-period values for the trend lines, `computers_online`, `computers_total`. One query over the existing tracking aggregates (`tracking_routes.py` `/dashboard`) |
| `GET /api/v1/dashboard/attention` | Ordered list of items, each `{kind, severity, workflow, group, since, ref, actions[]}`. Kinds: `ai_fix_waiting`, `workflow_failing`, `run_waiting`, `release_waiting`, `sign_in_expired`. A **state list derived from current data**, not an event log: an item disappears when its cause is resolved |
| `GET /api/v1/workflows/summary?group=&range=` | Rows for the group page and the group cards: per workflow, status, counts per status, last run, waiting tags. The workflow page reads the existing `GET /tracking/workflows/{company}/{slug}` plus `handled_by_rules`, `fixed_by_ai`, `fix_held` added to it |
| `GET /api/v1/fixes?status=waiting\|history&workflow=&group=&outcome=` | Fixes across all workflows (today they exist per workflow under `/releases/...`). Source of the dashboard cards, Fleet → Waiting and Fleet → History |
| `GET /api/v1/fixes/{id}` | One fix with the three sentences and the plain diff |

The state rule needs numbers the owner must fix: the **success target** and the **floor** below which the state becomes "Trouble". Proposal: target 95%, floor 85% over the range, with a minimum of 10 runs before judging (see O-4). Never shown as a promise.

The bell and the attention list read the same facts. The bell is the log (it says when), the list is the state (it says what is still open). A bell line that is already resolved stays in the bell, greyed, and no longer appears in the list.

**Notices to add** (existing `notices.add`, `services/notices.py`): `run_waiting` (shell spec B.16), `ai_fix_waiting` (exists), `release_waiting` (exists per the shell spec), `fix_deployed`, `fix_rolled_back`. Every line is one plain sentence with no values.

## B.5 Deploy, undo, reject

No new release machinery. The buttons call what exists:

| Button | Call |
|---|---|
| Deploy fix | `POST /{ver}/releases/{version}/release` with the fix's group, after the confirmation sheet |
| Undo (after deploy) | `POST /{ver}/releases/{version}/rollback` |
| Reject | `POST /{ver}/releases/{version}/reject` |

Invariants that stay: nothing is released without the admin, with no exception (see B.18: the auto-approve option is removed); `ai_fix_guard.check` must have passed before a fix exists; a submitted version number is never overwritten; the confirmation is a UI step only, the server does not trust it (it checks the admin's token).

**Audit lines** for each: `ai_fix_submitted` (exists), `ai_fix_released` with `approver` = the admin (exists; the `auto` value goes away), `ai_fix_rejected`, `ai_fix_rolled_back` (add). The confirmation sentence the admin saw is stored as the audit `reason` text.

**Deploy to many computers:** release already reaches computers through `runtime/sync.js` at their next sync (`Conxa-Shell-Redesign-Spec.md` B.14). "8 computers" in the confirmation is the count of computers whose signed-in person is in the workflow's group; "will pick it up at their next sync" is the honest wording because nothing is pushed.

## B.6 Approvals form and people

Extend `POST /api/v1/people` (`api/people_routes.py:91`) with: `first_name`, `last_name`, `run_groups[]`, `build_groups[]`. The server stores them through `services/access.py` and derives the rest: a group in `build_groups` is added to `run_groups`; **`can_build`** is true when `build_groups` is not empty; **`can_chat`** is true when `run_groups` is not empty. Validation on the server: email shape, at least one group in either list, every group exists in this workspace, the email is not an admin of any company (`409 email_is_admin`, A.11.3), admin-only. The invite reuses the existing Clerk invitation, with the names kept in the invitation metadata. **There is no seat check:** the only limit is the number of computers (B.19).

Add `GET /api/v1/people?status=invited|active` for the two lists, and reuse `PATCH /people/{email}`, `POST /people/{email}/revoke`, `POST /people/{email}/reinvite`, `POST /people/{email}/reassign`.

`GET /api/v1/me` (client token) returns `run_groups`, `build_groups`, `can_chat`, `can_build`; Conxa reads them at every sync and shows or hides the Chat and Builder tabs. The server also rejects a draft upload, name check or approve from a person with no `build_groups` entry for that workflow's group (`403`), so hiding the tab is never the only gate.

The confirmation sentence in step 3 is built from the form state on the client and **re-built on the server** for the audit line, so the two cannot disagree. Audit events: `person_invited`, `access_changed`, `person_removed`.

Components: a `useReducer` form with three steps, validated per step; the "Back" button never loses typed data; leaving mid-form asks once. Tests: required fields, both dropdowns None refused, Build adds the group to Run, an email that is already an admin, an email that already has a sign-in, the confirm sentence matches the saved record, Build None means `can_build` false and the builder calls are refused.

## B.7 Group access

Access is per group, so nothing new is needed in the access rules. `CLAUDE.md`'s "permissions follow a skill's `released_group_id`" and "roles and group permissions come from `services/access.py`" are kept as they are; there is no per-workflow exclusion list.

The group page's `GroupAccessSidebar` uses the endpoints that already exist: `GET /api/v1/groups/{group_id}/access` (extended to return each person's tag, **Runs** or **Runs, builds**, and their last run in this group) and `PUT /api/v1/groups/{group_id}/access` (add a person as run or run-and-build, change build on or off, remove). Removing a person from a group writes `access_changed`; the next sync answers that computer without the group's workflows (the existing "revoked sign-in is answered with an empty list" path, applied to that group). A run in progress finishes on the version it started with (shell spec B.14 "While running"). Changing a person's access here and in Approvals writes the same record, so the two screens cannot disagree.

Tests: add as run, add as run-and-build, build off keeps run, remove drops the group's workflows from the sync answer and leaves other groups, a `client_id` token cannot change access, the confirmation sentence matches the saved change.

## B.8 Fleet history and computers

History is read from existing version rows (`skillpack_versions_ns`, `origin == "ai_fix"`) joined with audit events; no new storage beyond B.3's `failure` and the audit lines in B.5. Computers tab keeps `GET /entitlements/machines` and `POST /entitlements/machines/revoke`; `MachineDeviceList` is deleted from Settings.

## B.8a Impact page data

No new storage. `ImpactPage.tsx` already reads `roi.estimated` (`value_amount`, `currency`, `by_workflow[].hours_saved`) from `GET /tracking/dashboard` and the saved assumptions from `GET/PUT /tracking/roi-assumptions` (`hourly_rate`, `currency`; PUT is admin only). The new page reuses that and adds: the group of each workflow (from the workflow list) for the **By group** view, the monthly series for the trend line, and the "excluded, no minutes by hand" list. The hourly rate is the only number the admin edits; minutes by hand per workflow come from the recording, so the browser never guesses them. Only runs that worked are counted; the figure is labelled an estimate.

## B.9 Settings pop-up

`SettingsDialog` mounts once in `AppChrome`, state in a tiny store (`useSettingsStore`: `open`, `tab`) and in the URL (`?settings=tab`) so it is linkable and the Back button closes it. Built on the existing `ui/dialog.tsx`. Each tab fetches its own data when first shown (`/me`, `/ai-settings`, `/ai-settings/alerts`), so opening the pop-up is instant. A tab's unsaved changes ask before the pop-up closes. Admin-only tabs (Company, AI, Alerts) show "Your admin chooses this" for anyone who is not the admin (kept from today's `AiPanel`). Sign out calls Clerk's `signOut` from the Account tab.

## B.10 Header tools and the bell

`PageHeader` stops rendering `AccountControls` and renders `<HeaderTools />` always, after `actions`. The bell keeps its 60-second poll; the refresh button also invalidates `['notices']`. Mobile: the same two buttons sit in the existing mobile top bar, in place of the removed switcher and picture.

## B.11 What the removed Healing page measured, and the new numbers

The old Healing page and Overview cascade charts (`OverviewPage.tsx` lines ~140–163, `HealingPage.tsx`) count "zero_token_heals", "healed with an AI agent" and "could not be healed". That is the old tiered-recovery story. With `Positioning-Local-First.md` §6, §9 and §11:

- Tier A recovery stays free and local: counted as **Handled by rules**.
- Tier B is no longer automatic. An AI step happens only when a person says yes, and the result is a **fix**. Count: **Fixed by AI** and **Fix held**.
- A run that stopped and was not fixed: **Failed** / **Needed a person**.

The tracking events (`tracker.js::reportFields`) already carry codes and counts; the cloud aggregation maps them to the new columns. If an older event shape cannot be mapped it is counted under "Handled by rules" only when it is a known Tier A recovery, otherwise left out and the page says "older runs did not record this". Never invent a number. Measure the five numbers per `Positioning-Local-First.md` §9 and show them by kind of change.

## B.12 Tests and verification

- **Backend (`conxa-cloud/tests/`):** fleet state thresholds, attention ordering, the attention list drops an item when its cause is resolved, fix words for every failure type (no raw page text can appear: fixture with hostile strings), a fix with no `failure` block still produces a card with a safe fallback sentence, deploy/rollback/reject by admin only and refused for a `client_id` token, per-workflow revoke removes the workflow from the sync answer, a duplicate invitation, an invite to an admin's email refused, an employee email refused on the dashboard API.
- **Frontend:** the three states of the status band, a fix card deploy flow with confirmation and undo, form validation per step and back/forward without losing input, the access dropdowns' keyboard and screen-reader behaviour, every empty/loading/error state, the settings pop-up deep link and Escape, mobile sheet.
- **Contract:** none of the new payloads contains a typed value, page text, label, address or file name.
- **Look:** run it in the browser (`npm run dev`), check 1280 px, 768 px and a phone width, and that `npm run lint` and `npm run build` pass.

## B.13 Build order (suggested)

0. **Rules first (B.17–B.19):** delete auto-approve of fixes; computers replace builder seats; cloud sign-up form and the employee-email gate. The in-app password sign-in waits for the O-10 spike.
1. **Shell:** new sidebar order, footer account button, header tools (bell + refresh), settings pop-up with tabs, redirects. Removes the visible clutter first and changes no data.
2. **Usage & billing** merged onto one page (front-end only).
3. **Failure record:** add `failure` to the AI-fix request and the stored record; `failure_words.py`; tests. Needs the runtime to send the code (a small change in the part that posts the fix).
4. **Fix cards:** `/fixes`, `/dashboard/attention`, `FixCard` with the confirmation; Fleet → Waiting and History; remove the Healing page.
5. **Dashboard:** fleet band and attention list only.
6. **Approvals form:** choice cards, stepper, extended invite endpoint; delete People.
7. **Workflows:** groups page, group page with the access sidebar, the five-tab workflow page. Old dashboard sub-routes redirect.
7b. **Impact:** move `ImpactPage` to `/impact`, add the sidebar item, group view and the "excluded" list.
8. **Polish:** motion, empty/error states, accessibility pass, docs.

## B.14 Docs to update when built

Also for the changes in B.17–B.19: `docs/Auth-and-Updater.md` (§1.1 app sign-in), `docs/Security.md` (SG-33 loses its auto-approve clause; new gap for the employee-email gate), `docs/archive/design/Positioning-Local-First.md` §11 and `docs/PRD.md` mentions of auto-approve and seats (owner edits `PRD.md` only for strategy), and `CLAUDE.md` (the AI-fix line "unless the workflow's `auto_approve_ai_fixes` (default off) is on" and the Questions-and-chat line on `can_build`).

`docs/UI-UX-Brief.md` (every screen above), `docs/App-Flow.md` (admin flow: fix card, approvals form), `docs/TRD.md` and `docs/Backend-Schema.md` (new endpoints, `failure` block, notice kinds), `docs/Audit-and-Control.md` (new events), `conxa-cloud/frontend/` `PRODUCT.md`/`DESIGN.md` only if the admin app gets its own design notes.


## B.17 Sign-up, sign-in and the employee-email gate

**Cloud sign-up form (A.11.1).** Today `app/onboarding/page.tsx` shows Clerk's `CreateOrganization`. Replace it with a `CompanyProfileForm` that posts to a new `POST /api/v1/onboarding` with `company_name`, `first_name`, `last_name`, `phone` (E.164, country code split in the UI), `position`. The server creates the Clerk organisation (backend API) with the company name, creates the workspace, stores the profile (admin profile in the workspace store) and creates the admin's own person record (O-9). Turn off "users may create organisations" in Clerk's settings so this server call is the only way an organisation appears. `proxy.ts` already sends anyone without an `orgId` to `/onboarding`; since the organisation now exists only after the form is complete, that is the gate. The server is the real gate: every admin API returns `403 profile_incomplete` until the profile exists. Validation is repeated on the server (non-empty names, phone shape, position from the list). Tests: each required field, a repeated submit makes one company, a person without a profile is refused by the API.

**The email rule (A.11.3).**

- New `services/access.py::is_employee_email(email)`: true when the lower-cased, trimmed email is a person (invited or active) in any workspace and not that workspace's admin.
- **Cloud (browser tokens, no `client_id`).** `current_principal` refuses an employee email with `403 employee_email` on every dashboard route, whatever the browser does. `proxy.ts` and the `/sign-in` and `/sign-up` pages show the calm page of A.11.3 when `/api/v1/me` answers that code, and sign the Clerk session out. A Clerk webhook on `user.created` and `session.created` (the public `/api/v1/webhooks/` path already exists) removes a brand-new account whose email is an employee's, so no orphan account stays.
- **No email lookup before sign-in.** The block is applied only after the person has proved the email is theirs (Clerk's email verification or Google). A public "is this email an employee?" check would let anyone test which emails are customers' staff, so none is built.
- **Invite side.** `POST /people` refuses an email that is an admin of any company (`409 email_is_admin`). Removing an employee (`POST /people/{email}/revoke` then delete) frees the email.
- **App (client tokens, with `client_id`).** An email that is neither an admin nor an invited employee gets no token: `POST /computer-sign-in` answers `403 not_invited` with the plain message of A.11.2. The wording never says whether an account exists.
- Tests: employee email refused on dashboard routes and allowed in the app; admin email allowed in both; unknown email allowed on the website, refused in the app; an invite to an admin's email refused; the webhook removes an employee-email account; a removed employee can then sign up.

**App sign-in screen (A.11.2).** Today `conxa-builder/python/auth_service.py` signs in by opening the browser (Clerk PKCE; `docs/Auth-and-Updater.md` §1.1). Keep that for **Google**. Add an in-app email and password form (`SignInPane.tsx` is the existing sign-in surface) that sends the credentials **straight to Clerk's Frontend API from the computer, never through a Conxa server**, then completes the same PKCE authorisation using the Clerk session it got, so the result is the same app token with a `client_id`, never admin. This is not yet proven: Clerk must accept an authorisation request carrying that session without showing a page. A spike comes first (O-10); if it does not work, the fallback is the in-app email box that opens Clerk's sign-in in the browser with the email filled in (`login_hint`), which still returns to the app by itself. Either way: tokens stay in the OS keyring as today, the first-run gate order in the shell spec B.14 is unchanged, and there is no sign-up in the app (`Create account` is not built; a new employee's account comes from the invitation email).

## B.18 Removing "let fixes go live without asking"

Delete the option, not hide it.

| Where | Change |
|---|---|
| `conxa-cloud/backend/app/api/ai_fix_routes.py` | Remove the `auto` branch in `post_ai_fix` (release when `auto_approve_ai_fixes`), `PUT /{installer_version}/ai-fix-policy`, `PolicyBody`; a fix always ends as `waiting_for_admin` with the `ai_fix_waiting` notice |
| Release rows | Ignore and drop any stored `auto_approve_ai_fixes`. A workflow that had it on now waits like every other |
| `src/WorkflowReleasePage.tsx` | Remove the "AI fix auto-approve" switch |
| Settings → Company, workflow Settings tab | The option is not built (A.4, A.7.3) |
| Audit | `ai_fix_released` no longer has `approver: "auto"` |
| `CLAUDE.md` and `docs/Security.md` SG-33 | Drop the clause "unless the workflow's `auto_approve_ai_fixes` (default off) is on" |
| `docs/archive/design/Positioning-Local-First.md` §11, `docs/PRD.md` | Remove "or turns on auto-approve for a workflow they trust" (owner approves the doc edits) |
| Tests | Delete the auto-approve tests; add one that every submitted fix stays waiting |

## B.19 Computers replace builder seats

- `services/entitlements.py` plans carry `seats` (1, 3, 10, 25, unlimited) and a `seats` meter. Replace with a **`computers`** limit; the meter counts active computers (the machine tokens behind `GET /entitlements/machines`). The numbers per plan are the owner's (O-11).
- Remove the seat check from invites and from `POST /people`. Enforce the limit where a computer joins: `POST /computer-sign-in` refuses a new computer over the limit with `409 computer_limit` and a plain message ("Your company has used all its computers. Ask your admin."), and posts a bell line to the admin. A computer already signed in is never switched off by the limit.
- The admin frees a computer from Fleet → Computers (`POST /entitlements/machines/revoke`).
- UI: Usage & billing shows "Computers: 12 of 15". No "Builder seats" text remains anywhere (`PeoplePage.tsx` `Seat`, `UsagePage`, `BillingPage`, the app's `EntitlementMeters`).
- Billing and pricing copy that names seats (`docs/PRD.md`, the pricing page) is the owner's to rewrite; this spec only removes the seat mechanics.
- Tests: the limit refuses the 16th computer and not the 15th; revoking one frees a place; an existing computer survives a lowered limit.

## B.15 Rule clashes

| Wish | Rule it touches | How this spec keeps both |
|---|---|---|
| One-click deploy of a fix | "The admin decides… AI fixes included"; nothing released without the admin | The click is the admin's; the server checks the admin's token. Confirmation sentence is stored in the audit line |
| Plain "why it broke" on the cloud | "A run sends the cloud only an audit line"; no page content | Only a failure code, step index and run id go up. Sentences are templates built on the cloud from those and the workflow's own step names |
| Remove People page | Admin needs a way to change or remove access | Approvals holds "Everyone with access"; if removed too, move it to Fleet → Computers (O-3) |
| Remove organisation switcher | A person may belong to several companies | Account tab shows "Switch company" only if there is more than one |
| Remove "let fixes go live without asking" | `CLAUDE.md` AI fixes: admin releases "unless the workflow's `auto_approve_ai_fixes` (default off) is on" | The option is deleted (B.18); the invariant becomes unconditional: the admin always releases |
| Employee emails cannot use the cloud website | Roles come from `services/access.py`, never from the client | Enforced on the server for every dashboard call (B.17), not only on the sign-in page |
| In-app email and password sign-in | "A token with a `client_id` is never admin"; the invite note "Conxa never sees or sends passwords" | The password goes straight to Clerk and never through Conxa's servers; the resulting app token still has a `client_id` (B.17) |
| Dashboard shows state (healthy / trouble) | "Never claim 100% reliable" | States are measured from counts over a range, never worded as a promise |

## B.16 Open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| O-1 | Audit was not in your list. Keep it in the sidebar? | Keep, between Fleet and Usage & billing. One line to move |
| O-2 | *(closed)* Access is per group, so there is no per-workflow revoke and no new access rule. | — |
| O-3 | Approvals still needs a place to change or remove an existing person. Keep the "Everyone with access" list on Approvals, or move it to Fleet → Computers? | Keep it on Approvals, below the form |
| O-4 | Fleet state thresholds: success target 95%, "Trouble" floor 85%, minimum 10 runs. Right numbers for accounting firms? | Start there; tune on real fleets |
| O-5 | Should Fleet include the Computers tab (moved from Settings)? | Yes, so each thing lives in one place |
| O-6 | "Not now" hides a fix card for one day. Right length? | One day; the bell and Fleet → Waiting still show it |
| O-7 | Should the Report a bug page become a small dialog like Settings? | Later; move the button now and keep the page |
| O-8 | *(closed)* Impact is its own sidebar item and page. | — |
| O-9 | What can an admin use in the Conxa app? A client token is never admin, so the admin's app access must come from a normal person record. | At sign-up, create the admin's own person record with Run and Build on **all groups**, including groups made later, editable in Approvals. They act in the app as a person, not as admin |
| O-10 | In-app email and password needs proof that Clerk lets the app turn a password sign-in into the same app token the browser flow gives (B.17). | Build a one-day spike first. If it fails, fall back to a screen with the email box that opens the browser sign-in with the email filled in |
| O-11 | The plans today count builder seats (1, 3, 10, 25, unlimited). What are the new computer limits per plan, and what happens at the limit? | You set the numbers. At the limit, a new computer's sign-in is refused with a plain message and the admin gets a bell line; existing computers keep working |
| O-12 | Verify the sign-up phone number by a text code? | Not now; collect it. Add a code later if it is used for support or billing contact |
| O-13 | An admin who also needs to be an employee of another company? | Not supported: one email, one role. They use another email |
