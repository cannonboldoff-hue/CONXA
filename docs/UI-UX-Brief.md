# UI/UX Brief

Every screen of the Conxa app and the website, as they are today. Rules for looks and wording: each app's `PRODUCT.md` and `DESIGN.md` (`conxa-builder/electron/renderer/`, `conxa-cloud/frontend/`). Flows across screens: [`App-Flow.md`](App-Flow.md).

| § | What |
|---|---|
| 1 | [The two UIs](#1-the-two-uis) |
| 2 | [Conxa app: start-up](#2-conxa-app-start-up) |
| 3 | [Conxa app: shell](#3-conxa-app-shell) |
| 4 | [Conxa app: Chat tab](#4-conxa-app-chat-tab) |
| 5 | [Conxa app: Builder tab](#5-conxa-app-builder-tab) |
| 6 | [Conxa app: states, settings, tray](#6-conxa-app-states-settings-tray) |
| 7 | [Website: public pages](#7-website-public-pages) |
| 8 | [Website: admin dashboard](#8-website-admin-dashboard) |
| 9 | [Known gaps](#9-known-gaps) |

---

## 1. The two UIs

| UI | Technology | Who uses it | Source |
|---|---|---|---|
| **Conxa app** (code name Build Studio) | Electron + React (Vite) + TypeScript | Authors and staff; admins too | `conxa-builder/electron/renderer/src/` |
| **Website** | Next.js 16 + Tailwind 4 + shadcn/ui | The public, and the admin after sign-in | `conxa-cloud/frontend/` |

Both use Tailwind, shadcn/ui (Radix), Clerk and TanStack Query. The app signs in with its own PKCE flow in the system browser; the website uses `@clerk/nextjs`.

---

## 2. Conxa app: start-up

Order: first-start downloads, required update, sign-in, legal gate, welcome.

### 2.1 First-start downloads (`BootstrapScreen.tsx`)

Fetches the engine and the recording browser, with progress per item. A failure names the address to allow on a company network. A version below the required one shows `UpdateRequiredScreen.tsx`.

### 2.2 Legal gate (`LegalGateScreen.tsx`)

**Purpose:** Blocking click-through acceptance of the Terms and Conditions and Privacy Policy before any route is mounted (PROD-17).
**Where it sits in the gate chain:** deps bootstrap → mandatory update → **sign-in** → **legal gate** → routes. It sits *after* sign-in because an acceptance is only evidence if it names the person accepting.
**Inputs:** The current version and document hashes fetched from the cloud, a summary of the key licence terms, links that open the hosted `/docs/terms` and `/docs/privacy` pages in the system browser, and a required "I agree" checkbox.
**Outputs:** An acceptance record written on Conxa servers against the signed-in user — identity, workspace, version, document hashes, server timestamp, IP, Conxa version, machine identifier. Nothing is stored locally.
**User goal:** Understand what the licence permits, accept once, never be asked again.

**Behaviour:**
- Rendered inside `AppChrome` so the frameless window's title-bar controls still work while it blocks.
- **Fail-closed:** if the cloud cannot be reached, a blocking "Can't reach Conxa" screen with a Retry button appears instead — the app never assumes acceptance.
- Dev builds (`!window.conxa.isPackaged`) skip the gate entirely, the same escape the deps gate uses.
- Bumping `CURRENT_LEGAL_VERSION` on the cloud re-prompts every user, because acceptance is recorded per (user, version).

**UX issues:**
- A Conxa outage blocks Conxa at launch even though recording and compiling are entirely local. This was a deliberate trade for enforceability; the retreat, if it bites, is to admit a user whose acceptance the server previously confirmed.
- There is no dashboard screen for the acceptance export yet — the rows are readable only through `GET /api/v1/legal/acceptances` and, in summary, on the Audit page.

### 2.3 Sign-in (`LoginOverlay.tsx`)

While the browser is open the overlay shows a "Cancel" link (`cancel_login`); cancelling returns to the plain button with no error. A timeout or failed sign-in shows plain text ("Click Sign in to try again"), keyed on the codes `login_timeout` / `login_failed` etc.; Sign in is the retry.

### 2.4 Welcome and guided tour (`FirstLaunchPage.tsx`, `components/tour/TourLayer.tsx`)

**Shown until answered, on a new computer and after an update** (`lib/tourScripts.ts::welcomeFor`), whichever tab it would open on. People who build are asked "Would you like a short tour?" ("Yes, show me" opens the practice picker; "No, thanks" goes home, which with nothing built yet is the builder's how-to-start page). Staff who only run see three picture cards (sign in to your apps, run it, schedule it), each opening its page, and the same question for the Chat guide.

**Tour.** A demo picker (four business processes) and a spotlight (`components/tour/TourLayer.tsx`): everything is dimmed except the control the step names, one short sentence beside it, "Step N of M". Steps: **Send** on the normal New workflow chat (name, group and practice page filled in), sign in to the practice company, record, answer, Test it, Run test, Approve, closing pop-up. The recording and question steps are locked to their card in the left column, never to the browser (a native view covers anything drawn over it); the browser shows the practice site's blue notes and ignores clicks off the next control. No skip link. The lock never lifts on its own; if a control is missing for 15 s the note offers "Leave the tour". During a question the expected answers are the only clickable options. In the browser panel shortcuts, the right-click menu, new tabs, popups and the address bar are off; the window itself can always be minimized, resized or closed. Approval in a demo signs nothing off. If Conxa is closed mid-demo, the next start offers the picker again. If the practice group cannot be made, the picker says so and can be closed. Replay: Settings → About → "Replay a demo" (people who build only).

**Chat in the guides.** The Chat steps use the real Chat tab, with “Run <practice workflow>” already typed: **Send** → the normal run card (its boxes fixed and **Schedule it** hidden during the guide) → **Run now** → the real browser on the right, sign-in the first time, any question before a step that can't be undone → the normal summary → **Finish tour**. A run that does not finish offers **Leave the tour**. Staff who only run pick one of the same four demos (the picker installs ready-made practice workflows) and get the Chat steps only. My workflows shows a “Practice” tag on them.

---

## 3. Conxa app: shell

- **Tabs.** The sidebar top is a tab control, Chat and Builder. A tab appears only if the server says the person may use it (`can_chat`, `can_build`, or roles and group permissions as a fallback). One tab means no control. With neither, a blocking screen reads "Ask your admin for access". A page in a tab the person lacks redirects to the one they have. The last tab is remembered; Ctrl N means a new chat in Chat and a new workflow in Builder.
- **Footer.** "Up to date · just now", a separate Sync now button, plain offline and failed lines.
- **Bell.** In the title bar; neutral count badge; a popover list, newest first, Mark all as read; opening it hides the browser like any dialog.
- **Folding order:** inspector to strip, then navigation to rail, then the inspector becomes a sheet over the workspace; the workspace never drops below 520 px (`lib/panels.ts`). Dividers are focusable (arrow keys move 16 px) and double-click resets. Widths and open state are remembered per computer.
- **Keyboard:** Ctrl K search, Ctrl N new workflow, Ctrl \ fold navigation, Ctrl . fold inspector, Ctrl E Human Edit for the open workflow. Esc closes dialogs and never stops a run.
- **Status vocabulary:** `●` ready, `▲` needs you, `✕` failed, `◐` in progress, `○` not started, always shape plus colour (`lib/status.ts`).
- **Inspector (320 px, 280-400, folds to a 44 px strip; workflow screens only):** lifecycle rows (Sign in, Record, Compile, Review, Test, Approve), details, and Human Edit.
- **Update banner.** Quiet: Restart and update / Later.

### 3.1 Browser panel

**Browser.** It slides in from the right; the page stays hidden until the slide ends and is placed once. With reduced motion it just appears. For a run the pane's close button only hides it.

When a test runs with **Show browser** on, the inspector folds to its thin strip, the left navigation narrows to its icon rail (neither is hidden), and a browser column opens beside the conversation (75 % of the window, not resizable; in a small window it gives up just enough to leave the conversation 320 px). It works like Chrome: a tab strip with each site's icon, title and ×, and **+** for a new tab; back / forward / reload (stop while loading); an address bar that takes a site or a search; right-click menus; and Chrome's keys (Ctrl+T, Ctrl+W, Ctrl+L, Ctrl+Tab, Ctrl+1–9, Ctrl+R, Alt+←/→). The browser is built like Claude's own: two thin rows (tabs with **+** and the widen and close buttons, then back / forward / reload and an address bar that shows just the site, e.g. `github.com`, until it is clicked) and the page filling the rest of the pane edge to edge, no bars, resizing with the pane (the page stays 1280 px wide at desktop layout; only its height follows). There is no status row, footer or coloured edge: live / finished, sign-in and recording state and their buttons live on the conversation's cards, and a finished test's browser is closed with the **×**. The page stays on the final screen after the run so the person can check the result; closing the panel (or starting another test) frees it. Hiding the panel folds it to a strip and does not stop the run; hiding or closing it brings navigation back exactly as it was. While the browser is open, the navigation toggle (title bar, Ctrl \) brings navigation back as its rail for that run only — the person's own navigation setting is never changed. The same applies to recording and sign-in (§12.2). While a dialog or sheet is open the page is hidden (a native view cannot be drawn over).

---

## 4. Conxa app: Chat tab

**Chat tab.** New chat, My workflows, My applications, Schedule, then Pinned and Chats (each row has Pin, Rename, Archive; no Delete). A chat answers in plain words and can propose a workflow with its fields filled in; only the person's Run or Schedule it button acts. The box has an attach button and an Ask for approval / Auto approve switch (Auto approve presses Run itself unless something cannot be undone, a password was taken from the message or a spreadsheet would be uploaded); files attached and not sent stay with their own chat until Conxa closes, and a chat's name never shows a typed password; a reply with attachments offers Run for every row or Read these files. Chats made before the tabs keep opening as planning chats.

### 4.1 My workflows (`MyWorkflowsPage.tsx`, route `/my-workflows`)

**List rows**: a wide list (`max-w-6xl`). Each row has the name, two lines of description (full text on hover) and **Schedule**, **Run from list** (only with fields) and **Run**, each opening the workflow's chat. The name is not a link: the single-workflow page was removed on 2026-12-28 and its old address goes to this page. The page scrolls with no scrollbar. While the first download runs, the grey rows say "Getting your workflows… The first time can take a minute."; Sync now pressed meanwhile waits for that same download. Every download also reloads My applications, which keeps the sign-in states it already knows.

**My workflows.** A searchable list; each row has Schedule, Run from list and Run. Running shows a live log in plain words in the chat, with Details under it; a popup question shows all choices equally, with Stop this run. Run opens the workflow's chat with the input card. Schedule and Run from list open the same chat with a guided conversation (§2.9a). "Auto approve" is on by default: a chat request with every required input starts by itself, except when a step cannot be undone, the message held a password or a spreadsheet would be uploaded; a file is read automatically only if the person switched it on themselves. A run started inside a chat that works needs no further press: its browser closes at once and the chat keeps a short summary written by code (name, saved files, warnings); a failed one keeps its steps and Done. Only one run at a time: another workflow's Run is disabled with a link to the open one.

What the admin shared with this person, run on this computer. Opening the page (and **Refresh**) signs the computer in and downloads. Each workflow is a card with its inputs (passwords hidden), a **Run** button, and a plain result line; the engine's own message is behind that line. A result also lists any saved files and warnings. There is no list of past runs on this page (removed 2026-12-28). A run in chat keeps its steps under its summary line. A person with run permission and no Builder seat sees only this page, with **Sign out** beside Refresh. Asking during a run comes later (LF-6). The app is called **Conxa** on screen since 2026-12-05; older mentions of "Build Studio" in this brief mean the same app.

**Failed run in a chat**: Close on a run that did not finish removes its card. The line left in the chat shows the reason and the values used (never passwords), with **Run again** (a new card in the same chat, filled in) and **Report this problem**.

**Report this problem**: a quiet button on every ended run, good ones too (the chat's run card, the run page). It opens Report a bug (`/report-bug`, open to staff as well) with the note filled in and the run's log in an editable box: "This goes to the Conxa team when you press Send report, and not before." The person can change it or press **Remove this log**. This form has no AI tidy-up and no workflow picker. After sending it says "Report sent". The same button sits in the workflow chat (the report opens with that workflow picked) and in the New workflow chat; those open the normal form, with no run log.

**Approved, not yet released.** It is in the author's own list at once, with chat, run, list and schedule, as one entry; the release later replaces it in place and schedules carry on. The test card has no AI helper switch; a workflow with AI agent parts says the test uses AI credits.

### 4.2 Questions during a run (`RunQuestion.tsx`)

**A run that needs a decision**: an amber box under the workflow with the popup's own words and one button per
choice; a choice that changes or removes data is red and says so. No answer is preselected.

**Question card for a changed choice**: the same `RunQuestion` card as a popup question (title, message, one button per choice), no new component. Titles: "Which one did you mean?" (a list option) and "Is this the right one?" (a button with another name). The message reads "Step 4 (Pick the report type): you asked for "QR". The list has no "QR". Closest first:" or "Step 6 (Save the client) uses "Save". The page no longer shows "Save". What it shows now, closest first:", then "Your answer is kept for this workflow and used next time." Buttons: the candidates, closest first, then "None of these, stop the run". Scores are not shown (they are in the run's recovery log); the run window is open, so the person can look at the page. A list that stops here says "Stopped at row N: it needs your choice. Run that row by itself, then continue."

**How often**: the test card and both run question cards show "Next time this shows up" with *Just once*, *Sometimes* (picked at first) and *Every time* above the popup's own choices (`OftenPicker`). The hand-over bar on the page asks the same after Done, asks once more when what was done may not be possible to undo, and has "Move this bar" for when it covers a button. While the page is the person's, the test card and the run log say "Waiting for you: do your part in the window on the right, then press Done there."

### 4.3 Guided conversations: Schedule and Run from a list (`components/conversation/guided/`)

**Guided conversations**: Schedule and Run from list are conversations in the
workflow's chat. Conxa's questions read as messages, the person's picks as their bubbles with a small **Change** link, and the
one waiting question sits above where the message box was (the box is hidden until it is answered or cancelled). Choices are
full-width outline rows, never clay and never preselected; the one next action is clay. Every question has **Cancel**. A
conversation that was replaced or is older than 12 hours shows "This was left unfinished." and **Carry on**.

- **The clock** (`ClockPicker`): a flat round face, 208 px, with twelve round buttons and a thin hand; `9 : 00` above it switches
  between hours and minutes (00, 05 … 55), with AM / PM beside; picking an hour moves to minutes. Under it, "Or type the exact
  time" for any minute and for the keyboard.
- **Schedule**: which workflow (searchable above 8), time, how often, which day (Today / Tomorrow / Another day), one question
  per field (choices for a fixed set, **Choose the file** for an upload, a password box, **Leave it empty**), then the sentence,
  the values and **Yes, schedule it**. Done shows **See your schedules**.

**Run from a list**: **Choose the file**; a message with the row count, what was
tidied and the file's notes; "I will fill the fields like this:" with one line per field (column, example, how a date or number
is read, a warning in amber, **Change**); one question per unsure or missing column; one per row that needs a look (reason,
boxes and **Use this**, **Leave this row out**, **Leave all N rows out**, **Check again**, **Choose another file**); then
"This runs X N times. Shall I start?" with **Yes, run N rows**. Running is a card with the counts and **Stop after this row**;
rows already run say so and offer **Start this list over**, which asks again.

**Attach a folder** (chat, beside the paperclip): for a workflow that takes a file, the folder opens as a list, one run for each file; a plain line says why when it cannot, or how many files were already run and are left out. A password said in the message is used and stays in the chat history as plain text. A folder list does not offer "Run lists like this by themselves".

**List readings and schedule**: **Change** under a date or number column offers example forms (31/12/2026,
1.234,56) and, where Conxa cannot tell, "Exactly as in the list". "Run lists like this by themselves" at the last list question
asks when (set time with the clock, or when a list arrives), which days and which folder; the result is one plain sentence
saying when and from where.

**List clean-up and guesses**: a guessed column, including one suggested by the model on this computer ("…by reading your list, but it is not sure"), is asked ("Is “Alpha” the right column for Client name?",
**Yes, that's right** / **Pick another column**) before anything is checked. A quiet line says how many cells were tidied, with
up to five examples (row, field, before, after). "Left out: row 3, 7" has a **Put them back** link, and the counts add "N left
out by you".

### 4.4 My applications (`MyApplicationsPage.tsx`, route `/my-applications`)

The apps of the groups the person's workflows belong to. Each app row has its own **Check** (spins until answered; several run at once; tries the saved sign-in on the real site in a hidden browser; an app that cannot be confirmed reads "Could not confirm the sign-in", never "expired"; the line reads "Could not confirm the sign-in. Check again, or sign in"), its own **Sign in** (a sign-in Conxa already proved shows "Signed in" at once, with no second check, and the browser panel closes when it finishes), its state (Signed in / Sign in again / Not signed in / Not checked) and "Last checked"; each group has **Check all** at the right end of its name row. Opening the page never starts the engine; Conxa checks every app once, ~15 s after it starts. Sign in opens the browser panel beside the page (sidebar stays full width, browser narrower). A browser belongs to the page it opened on (a chat, My applications): leaving that page tucks it away, coming back shows it again; the header Browser button also returns to that page. A sign-in browser (My applications or the Build chat) has an **✕ "Close and cancel sign-in"** at the top right; it closes the browser, ends the sign-in (a chat sign-in card shows Cancelled, My applications says "Sign-in cancelled. Nothing was changed.") and frees Conxa for the next sign-in or run.

### 4.5 Schedule (`SchedulePage.tsx`, route `/schedule`)

List of schedules with last result (glyph and words), Remove behind a confirm, and New schedule, which opens a guided conversation with a round clock (§4.3).
Rows also have Run now and Pause/Resume. After Run now a row says "Started. The result shows here when it ends." and refreshes every 5 s for 10 minutes; a list that is running blocks a second list with "Another list is running (…). Start this one when it finishes."; a list file's check lists empty lines left out and rows that say the same thing.

---

## 5. Conxa app: Builder tab

**Builder tab.** New workflow, App maps, Search, Pinned, then group names (click one to open its group page; the arrow folds it) with their workflows. New workflow is a short chat that asks at most for the group (only groups the person may build in); recording starts on the search page. There is no name box: Conxa names the workflow when it is built. The name of an archived workflow can be used again. Publish and New group are gone; Approve sends the workflow to the admin.

### 5.1 New workflow, sign-in and recording

"Create and start recording" docks the browser column in on the right.

- **New workflow chat:** two or more groups: "Who should be able to run this?" with one button per group. One group, or a draft that names one (New workflow on a group page): no question and no group shown, only **Start recording** (`lib/newWorkflow.ts::settledGroup`). Nothing is created until a button is pressed, because `/new` is also the Builder tab's first page. A line says Conxa names the workflow when it is built. While groups load it says so; if they cannot be read it offers **Try again**. The practice tour alone still types a name and presses Send. A group whose Google sign-in is missing gets "Sign in to Google in this group once" with a **Sign in** button.
- **Getting ready:** "Opening the site…" in the page area until the site's first page is up; each tab shows a spinner while it loads.
- **Sign-in:** one line asks for it ("Please sign in to {App} in the browser on the right. Recording starts by itself once you're in."; "again" when there was a saved sign-in, "The test runs again by itself" before a retest). The card says "Sign in to {App}", "Waiting for you to sign in" (the web address on hover) and carries **I'm signed in** / Cancel (and **Save anyway** when the check couldn't confirm). Pressing the button is rarely needed: once the sign-in tab leaves the login page the conversation confirms the sign-in itself and moves on ("Signed in to {App} — detected automatically"); an automatic check that comes too early is silent.
- **Recording:** the pane shows only the browser; the red dot, "Recording · mm:ss", the captured count and Discard / Pause (Resume) / **Finish and save** are on the conversation's Recording card (the tour's "finish recording" step points there). Paused: the card says nothing you do in the browser is recorded. The title bar shows a Recording / Paused chip, and its Browser button shows whether the panel is open.
- **Tabs:** the tab strip is the top row; a tab the site opened carries a **New** badge until it has been looked at.
- **Widen:** the widen button in the tab row gives the browser the room and folds the conversation to a 64 px rail (captured count, tab chips, **Show conversation**). While widened, the tab row also carries the one button a person must still be able to press: **Finish and save** (recording) or **I'm signed in** (sign-in).
- **Group page Connect:** the sign-in page opens in the right-hand browser, with its tabs and address bar; Done and Cancel stay on the app's row.
- **Fallback:** with no panel, or from a dialog that has nowhere to draw it (the run gate, the older record dialog), recording and sign-in open the separate Chromium window as before.

**"Did you sign in?" card (Build chat).** One card per site (`hubspot.com`), even when the sign-in used more than one host. The message above it says the sign-in was kept and, when a card follows, asks for the answer before claiming it can be used.

### 5.2 The workflow's conversation (`WorkflowConversationPage.tsx`, route `/w/:workflowId`)

**Questions**

The pinned question above the composer cannot be hidden. A question asked during a test or a Chat run also waits above the message box; the thread keeps a “paused” card with the steps. A question is one plain sentence with short choices; its paragraph is empty unless it holds a fact the answer needs (`clarify.py`), and no model rewords it. Every question card has Back and a clay Continue button, no warning mark and no question number. In a run of questions a single choice moves on as soon as it is picked; the last question, or the only one, waits for Continue, and a tick-list always does. A tick-list with one value is a yes / no card (“Last time it was “X”. Will it be different next time?”). The typing box is behind “Type something else” (shown straight away when typing is the only answer); typed words are what Continue sends. Enum inputs are dropdowns. My workflows is ordered by name.

**Cards**

- **Clarify "fork" question** (`ClarifyQuestionCard`, no new component): title "When “<popup>” appears, what should this workflow do?" (the line may be reworded by a model; the choices never are). Choices: each button of the popup (the one recorded is marked, a risky one says picking it here lets it run without asking), "Let the person running it choose each time", "Pause and ask me each time", "Stop the run".
- **Clarify "coverage" and "chosen values" questions** (`ClarifyQuestionCard`, no new component): *coverage* asks "Does this cover everything you wanted?" (only when the understanding check finds a clear gap between what the person said and what was recorded; "Yes, that's everything" / "No, something is missing"). *Chosen values* asks "Which of these change each run?" as a tick list of page addresses and records; the ones the person's description implies change are pre-ticked, uncertain ones are listed unticked, and the body names any clicked item that cannot yet change each run. Both come before every other question, and Test is not offered until they are answered (questions cannot be skipped; the open one is pinned above the composer, and typing your own words answers it). The workflow summary card now opens with one sentence saying what the assistant understood the task to be, and names the inputs a run will ask for.
- **Action strip and typed commands.** Every workflow screen ends with one row of buttons — one per action the lifecycle allows right now (Sign in, Start recording, Compile, Answer questions, Test it, Fix it, Approve, Open Human Edit), led by the lifecycle note. Typing the same thing ("test it", "approve", "record that again", "open the invoice workflow") does the same: harmless actions run at once; anything that records, spends a credit, sends data or approves first shows a *Confirm* card (`ConfirmActionCard`: label, one-line description, Confirm / Cancel) and nothing happens until it is pressed. Opening something shows a one-button *link* card. A question is never mistaken for a command: only a short message with a command word is even considered, and only for an action that is allowed at that stage.
- **No capture buttons.** The recording card has no *Capture a value* or *Capture a table or list* button, so a new recording reads nothing back. Workflows that already read values still run and show them as before.
- **`fork_variant` card** (`ForkVariantCard`): optional "Record what happens when “<popup>” does NOT appear?" with *Record it now* / *Skip*. Recording reuses the normal recording card; finishing it posts a plain-language comparison and leaves the first recording untouched. Known issue: only one such offer is shown per compile.
- **"How can we tell it worked?" with completion checks** (Proof of Done stage 4): beside the compiler's text checks, each step that starts work gets one pre-ticked line in everyday words ("After Upload a file, the app confirms it received it and you see “upload complete” on the screen"). Ticking agrees to it; if it is not true afterwards the run says it couldn't confirm. For a step that can't be undone this question can't be skipped or assumed, and publishing says in plain words which step is waiting on it.
- **Test card outcomes beyond pass/fail** (`TestRunCard`, Proof of Done): *Test finished — please check* (▲, `outcome: done_please_check`) lists the plain notes ("I couldn't confirm that “Rename the file” finished.") and the assistant says to look before approving; *Submitted — finishing on its own* (`submitted`); *Couldn't confirm it worked* and *Only part of it was done* (▲, a `failed`-state card whose `outcome` is `couldnt_confirm` / `partly_done`) keep the runtime's own sentences and never claim “nothing was saved”. Such a test is not stored as failed: the workflow reads *Couldn't confirm* / *Partly done* (▲) in badges and lists, its status line says to look at the result in the app and test again, and Approve stays closed. A passed card has a *What was checked* disclosure listing each step as confirmed / couldn't confirm / still working (depth is one click down, never removed).
- **Unproven pass and couldn't-run.** *Test finished — please check* lists each step the run could not prove as a tick box ("Look at the app and tick each one that really happened"); *It worked — approve and send to admin* stays disabled until all are ticked, and there is no plain Approve. A test that could not run (hidden window) or whose test copy could not be built shows *The test couldn’t run* / *The test didn’t start* (▲) with *Run the test again*, says nothing is wrong with the workflow and that its last result has not changed. Steps the person answered "No, just do it" to are named on the test-inputs card ("You said to go ahead without asking on …"); the checkbox stays.
- **AI agent parts, plain wording.** The Add step menu calls a span "AI agent does a part"; the step list titles it "The AI agent does a part on its own" (only a confirm-only question is "A person confirms before the next step"). A new one starts with an empty goal. A refused move, insert or removal that would put it right before a step that can't be undone shows one toast: "A step that can't be undone can't come straight after a part the AI agent does on its own. Put a normal step between them." The test card never asks for the agent's own answer as an input, lists each span once ("Step N of M" never passes M), says why a span ended unfinished ("The AI agent gave up on this part: …"), and with an agent part the greyed "Keep the AI helper off" box reads "The AI helper has to stay on: this workflow has N parts the AI agent does on its own." The Remove step dialog says "removes the step from the workflow".
  Human Edit's default description of a span is the same plain title (never "Agent span — agent span goal"). Before a test, the chat says in one message when an AI agent part has no goal yet and is left out of the test, and when the workflow uses the AI agent more than 5 times (a run stops before the 6th; the failed card says so in the same words). A test ended after the person allowed the agent's step that can't be undone says "Only what you allowed was done; nothing more was sent", never "Nothing was sent".
- **Test card `waiting_fork` state** (`TestRunCard`): "A popup needs your decision: “<popup>”" with one button per choice (the recorded one labelled "what you chose when recording") and *End the test here*. Known issue: no screenshot of the popup is shown on the card yet.
- **Popup text boxes and remembered answers**: the test card and both run question cards show one labelled text box per box on the popup, above the choices, and one line saying the answer is remembered. The run cards also say the answer and anything typed go to the admin; after the run: *Your popup answer was sent to your admin. If they approve it, everyone gets it.* On the website's Versions tab such a version reads *Popup answer from <name>* with one line per answer (what is pressed, what is typed), and the usual Release, Reject and Roll back buttons. Human Edit's diagnostics panel lists *Popups this workflow answers* with *Remove* on each.
- **One card per kind of question**: steps that may not be possible to undo are one card with a ticked row per step (button, then page); "How often should each of these happen?" is one card with three choices per row, and the arrow stays off until every row is answered.
- **Run cards** keep the last picture of the page; a failed run says why in one sentence, the raw reply stays behind the summary line.
- **Chat versions.** an approved workflow that was changed lists "<name> · Version 1" (marked Read only) above "<name> · Version 2" under its group. An old version opens with no message box, no buttons, and a link to the current one.
- **Approve state.** once approved, the next-step row under the chat shows a green, disabled **✓ Approved** button. A change or a new test run brings the orange **Approve** back. A practice demo shows the same state, but nothing is signed off.
- **Saved status and Versions** popover beside the workflow title. A rejection shows the admin's reason. "Two people changed the same thing" offers Use mine / Keep theirs.

### 5.3 Group page (`GroupPage.tsx`, route `/groups/:groupId`)

A group's home: its apps and their sign-ins, and its workflows. Groups are made, renamed and deleted only by the admin on the website.

- **Usage.** The builds and AI credits cards sit in the title bar, right of the group name.
- **Applications.** An open section with an "Applications" heading and one-line explanation, a summary row (status glyph + "N of N still need signing in", **Check all**, **+ Add app**), then flat app rows (name, with the same words as My applications, "Signed in / Sign in again / Not signed in / Not checked / Could not confirm the sign-in…  · site", and "Last checked" beneath it; full address in the tooltip; a not-signed-in row has a sign-in glyph, never a ticked shield; **Check all** shows only when at least one app is signed in). Only the app being signed in to gets a tinted row; a signed-in row shows **Check** (tests the saved sign-in) and **Open** (shows the app in the browser pane, already signed in; only **Close** ends it and nothing is saved back), and per-app Reconnect / Edit / Remove sit behind a "…" menu (in a group the company shares, Remove is replaced by the line "Only your admin can remove this application."), and the idle action reads **Sign in** (**Sign in again** when expired). **New workflow** (clay, the page's one primary action) moved out of the header into a "Record a workflow" box at the foot of the column. The browser pane lost its `>>>` arrows and two-line header; it now opens with one status line ("Waiting for you to sign in to GitHub", login URL on the right) above the docked Chromium. Design reference: `docs/archive/artifacts/group-signin-redesign/`.
- **Learned sign-in (P0: Application Authentication Recording, 2026-09-25):** **Done is the only way a Connect session ends.** Clicking Done tries to learn a structured sign-in definition from the session and self-tests it before saving; a definition that doesn't pass keeps the window open with an amber "Couldn't confirm you're signed in yet — finish signing in and click Done again" caption plus a **Save anyway** button (force-saves the session with no definition, same as before this feature existed). A row whose app has a learned definition shows no `detect_warning` regardless of whether a Success URL is set — see `docs/TRD.md` §5.3. While a sign-in is open the row shows a still key icon (the person's turn, not a spinner) and "Finish signing in in the browser window, including any code or extra step the site shows you, then click Done once your app has opened." While Done checks, the row says "Checking that you're signed in. On some sites this takes up to a minute." A Done while the person's own page is still a sign-in step (a password box, code boxes, a one-time-code field, a page with only a handful of controls such as a robot check, terms or "approve on your phone", or a page still redirecting) is refused with "The site is still on a sign-in step…" and never learns that page. When Conxa cannot check an app by itself, the amber note says so in plain words with a **Sign in again** button and, in the group page, an "Or type the page address yourself" link to Edit, where the Success URL field has a hint.
- **Verified vs. assumed:** a green "ready" row means a saved session file exists — it does not by itself mean that session was recently confirmed to still work; `checked_at`/`verified` (`GroupApp`, `group_auth_status`) track that separately. `GroupAuthWizard` renders a ready-but-unverified app with an amber (not emerald) status dot, an "Not verified recently — may have expired" caption, and a **Check now** button in place of the empty action slot — a bounded, user-initiated probe of that one app (`cmd_check_group_app_auth`). The Applications panel header also gained a small **Check all** action next to the group's ready/blocked summary line, which probes every captured app in the group at once. The group header and Check all show green only when every app is verified (`apps_verified`); an inconclusive probe shows the amber row with its `check_note` and "Not signed in until confirmed", and an expired one shows red with a **Reconnect** button (Reconnect is also in the "…" menu for any ready app). A Connect whose self-test passed marks the app verified immediately; "Save anyway" now records "Confirmed by you" (the person's word counts on a site Conxa cannot check, until a check finds proof they are signed out, see `docs/TRD.md` §5.3); the answer otherwise stays until the next check, as on My applications: Conxa checks every group's sign-ins once shortly after it starts (one group at a time), opening the page checks nothing, and a check carries on if you leave the page. The recording gate still re-checks answers older than 10 minutes.
- **Workflows.** One row per workflow: name, stage badge, app tags, Inspector and Delete, and the next action (record, build, edit, test). The test panel opens under the row, one at a time.

### 5.4 Compile (`CompileCard`)

Building shows as a card in the workflow's conversation; there is no separate build panel. Finishing asks the questions in the conversation. The first build uses one build credit; building again uses AI credits. Every backend `quota` event refreshes the usage cards as credits are spent.

### 5.5 Human Edit (`HumanEditPage.tsx`, routes `/edit/:skillId`, `/human-edit`)

Review and change the steps of a built workflow. `HumanEditListPage.tsx` lists built workflows, the ones that need a look first.

- **Header:** "Back to conversation" (a labelled button, not an icon) when Human Edit was opened from a workflow's conversation (`?from=/w/<id>`); the primary button there is **Test changes** — it saves the open step, posts the test card into the thread and goes back. There is no Approve here: approval follows a passing test, in the conversation. Reached from the old group page instead, an **Approve** button is there instead.
- **Step editor:** one scrollable page per step (the Element / How it's found / Validation wizard was removed 2026-11-13). The raw selector editors live under the Advanced disclosure.
- **Step rows:** the step's name leads (the number stays as a small secondary badge) and each carries a type chip in the action's colour — pink for click/select, blue for type, purple for navigate, grey for scroll/hover; clay is never a step-type colour.
- **Conversation pane:** the workflow's own thread, 340 px (300–440, drag or arrow keys, double-click resets), hideable to a 44 px strip, scoped to the selected step (the composer says which). A proposed change is a card with the exact change and Apply / Undo, through the same gates as before; applying or undoing one reloads the editor. The card names the change in plain words ("Change the step's description"); "Show exact change" holds the field's own name and labelled Before / After values. A change to where a step acts (its element or page address) is never offered, and applying one is refused with a plain line pointing to Human Edit. Until the first words of a reply arrive, the reply line reads "Working on a reply" with a seconds count. **New conversation** (header button, shown once something was said since the last one) adds a divider line "New conversation · time" with "Conxa won't use the messages above in its replies. Questions and changes above still work."; nothing is removed and every card above keeps its buttons. **Edit** (small pencil link under the person's last message, shown only while nothing but Conxa's reply followed it and no reply is being written) opens the text in place with Cancel / Send; Send replaces that message and its reply with the new text and one new reply. On any other message there is no Edit (WF-12 12.7). A link to Human Edit reads "Open step N in Human Edit". The old copilot launcher, panel and verify card were removed; their history is imported into the thread once.
- **One plain question per step.** `StepEditor.tsx` opens every step with a `StepEditorHeading`: a "Step N · <type>" eyebrow plus a plain-language question ("What should this step do?").
- `StepConfigForm.tsx`: the Intent field is a bare "Description" label (no card chrome), and Navigate's "URL" field is "Page address". The raw selector list, selector-channel (CSS/ARIA/Text/XPath) card, frame-context card, anchors card and `ElementFingerprintCard` all moved behind a single closed-by-default "Advanced" `Collapsible` — nothing was removed, it's just out of the way until opened. The non-wizard step layouts (navigate/scroll/upload, if_present) wrap `RecoveryAnchorsCard` in its own closed-by-default "Recovery hints" disclosure the same way.
- `components/validation/AssertionEditor.tsx`'s check rows show a hollow status circle + plain description + mono `type: "target"` + a **Blocks step** pill and an × remove button. The old single "+ Add check" button is now four one-tap quick-add chips (Text appears / Text disappears / Page address changes / Element state changes) plus a **More check types** popover for the rest of `ASSERTION_TYPE_GROUPS`. A newly-added check now defaults to `required: true` ("blocks step") instead of `false`, matching the redesign's framing that an added check is meant to actually verify something.
- **Header:** Workflow plan and Input variables as buttons, undo and redo, and a **More** menu with Suggestions, Diagnostics and the AI credits badge. Tools open as dialogs.
- `WorkflowViewer.tsx` — step list with action/intent display; each row also renders a `BranchSummaryBadge` and safety badges (`allow_forced_action`/hover-chain — 2026-07-10) via `StepBadges`, and an indented collapsible `BranchSubList.tsx` under any `if_present` step, previewing its nested body (clicking a nested row selects the parent step and focuses that nested index — `editorStore.focusedBranchIndex`). **Tab-boundary dividers:** `workflowViewer/TabDivider.tsx` renders a labeled rule ("Tab 2 — example.com") wherever consecutive steps' `StepEditorDTO.tab.id` differs, so a workflow that opens a new tab mid-recording reads as visibly crossing tabs instead of looking like one continuous page. Backend-only otherwise: `tab_open`/`tab_switch` markers already had labels in `describe.py`, unchanged.
- `branch/BranchBodyEditor.tsx` — add/remove/reorder + per-step inline editing for an `if_present` step's nested body. Deliberately not built on `StepConfigForm` (whose `patchStep` calls are hardcoded to the top-level `step_index`); a standalone, path-aware editor instead, visually consistent with `StepConfigForm`'s card idiom. Reorder is up/down buttons, not drag-and-drop.
- `WorkflowPlanPanel.tsx` — read-only `intent_graph`: goal, per-step intent + verification anchor, decision points, expected end state.
- `DiagnosticsPanel.tsx` — compile report detail, LLM router stats, compiler policy version, required runtime, structural-fingerprint presence, and the selected step's `stable_hash`/`compat_fingerprint`. Distinct from the landing page's "Diagnostics" card (raw backend metrics JSON, unrelated concept, still only on the no-skill-selected state).
- `ParameterizationDrawer.tsx` — declared variables render as a single-line-per-row table (name/label/type/default/optional/sensitive) instead of a six-field card, with the `{{`/`}}` braces built into the name input's frame rather than shown as a helper line below it — the same field is reused in "Turn a recorded value into a variable" (renamed from "Find & replace") so its second input can no longer be mistaken for free text. The header-level "+ Add" button is gone; a full-width dashed "New variable" strip appends a row instead, leaving "Save variables" as the tool's only primary action. A new "Optional" checkbox (auto-checked and disabled once a Default is set) marks a variable as not required at execution — see `docs/Backend-Schema.md` §3.1's `SkillInputVariable.optional`. The footer sits below the panel's own bounded scroll region (not the shared dialog `ScrollArea`), so it stays in view instead of scrolling out of reach — see `HumanEditPage.tsx`'s per-tool branch around the `variables` case.
- **Questions before editing.** A freshly built workflow opens `ReviewQuestionsDialog.tsx` first (one question at a time, no close button) when loop or optional-popup questions are open.
- **"This step can't be undone"** is a box in a step's advanced part. Left-out steps have **Put back** buttons (`LeftOutStepsBar.tsx`).
- **Help.** An "i" opens a plain summary with an expandable "Technical details" part (`components/ui/info-hint.tsx`, copy in `lib/editorHelp.tsx`).

### 5.6 Test

A test runs from the conversation's test card or the workflow's row on the group page (`WorkflowTestRow`). There is no Test page.

**Inputs:** Test inputs for that one workflow, entered inline. In the chat's Test inputs card a one-line box that gets text with line breaks (pasted, or Shift+Enter) turns into a multi-line box that keeps them, with the note "This has more than one line. The line breaks are kept and typed as they are." A table input is shown as lines (`Alice | Adams | …`) with its column names in plain words; the card's summary line cuts a long value to about 80 characters. An input an upload step reads is marked *File* and has **Choose file** and **Choose folder** under it, with "A folder uploads every file in it, where the page accepts many files."

**Cancel + elapsed time:** each running test's "Testing…" label shows live elapsed time, and a Cancel button appears beside it — calls the runtime's `cancel_execution` MCP tool (via a `cancel_test_workflow` backend command that tracks the run's `run_id`) so a stuck or unwanted test returns to idle in a few seconds instead of only ever ending via the runtime's own 900s subprocess timeout.

A passed run that has a warning shows it as a line on the card.

### 5.7 Inspector (`InspectorPage.tsx`, route `/workflows/:workflowId/inspector`)

Read-only view of a built package: file tree and preview, **Open in Explorer** and **Rebuild package**. Opened from the workflow's row on the group page.

### 5.8 App maps (`AppMapPage.tsx`, route `/app-maps`)

Answers "what does Conxa know about this app?" from the workflows built on this computer and shared by teammates (`docs/TRD.md` §12.5).

- **Top strip:** one tab per app (host), each with its workflow count; the workspace id is appended only when this computer holds maps for more than one workspace. Opening the page also shares maps with teammates in the background (`sync_app_graphs`, failures ignored).
- **Graph (left):** an SVG drawn in columns by distance from the entry screen. A node is a screen — its route (`/orders/:id`) and a few title words — with an amber count badge when popups were seen after something done on it. An arrow is an action that leads to another screen, labelled “click “Upload””; an amber “N popups” pill sits on the arrow when a popup followed it. Actions that stay on a screen are listed in the side panel, not drawn. The **Highlight workflow** selector dims everything that workflow does not use. Nodes and arrows are keyboard-focusable (Enter/Space selects).
- **Details (right, below the graph on narrow windows):** a screen (title words, which workflows use it, what is done on it), an action (where it goes, how often seen, its effect, the input it is bound to, the popups that follow), or a popup (how many recordings it appeared in vs. the same step ran without it, each button with how often it was chosen, risky buttons marked). A popup panel ends with **What should runs do?** — a standing answer for that popup in this app: *Nothing set (a person is asked)*, *Always press “<button>”* (risky buttons are marked and need a tick-box “I understand it will run without asking”), *Always ask a person*, or *Stop the run*; **Save** is disabled until something changes. It applies to workflows on this app the next time they are published. A popup that real runs met but no workflow covers reads “No workflow has recorded this popup yet. Seen in N real runs.” and can still be given an answer here. Screens and actions are read-only.
- **Empty state:** “No maps yet — Compile a workflow and the app it ran on shows up here.”

### 5.9 Report a bug (`ReportBugPage.tsx`, route `/report-bug`)

**Purpose:** Let any workspace member send a bug report — description, the page it happened on, a contact email, and file attachments (screenshots, a screen recording, logs) — straight to the team's inbox, without leaving the app.
**Inputs:** A large free-text description (required); an optional workflow picker (the whole workflow, with its recording, steps and chats but never saved sign-ins, goes as one zip, items that do not fit the size cap are named in the report); the sender's email is taken from the signed-in account, not typed; and up to 5 files (client-enforced 25MB combined size cap; the picker accepts images, video, `.log/.txt/.har/.json/.pdf/.zip`).
**Send button (two clicks):** the first click ("Tidy up with AI", `cmd_polish_bug_report`, task `bug_report_polish`, AI credits) rewrites the note into plain sections in the box for the person to edit; the second click ("Send report") sends. If the AI fails, the text stays and the next click sends it. Editing the text resets to the first click.
**Outputs:** `POST /api/v1/bug-reports` (`docs/Backend-Schema.md` §5.9b) sent from the app's backend (`cmd_report_bug`) straight to the cloud with the signed-in person's token. A success toast clears the form; a failed or oversized submission shows the error inline via the existing toast/error styling.
**User goal:** Report a problem with enough detail and evidence (a recording beats a description) without opening email or a separate tool.
**Status:** Implemented. Entry sits at the bottom of the Builder tab's sidebar, above the account button (same place the dashboard had it). No stored ticket or inbox in the dashboard — this is a stateless mailer; see TODO.md for a possible future in-app report list.

---

## 6. Conxa app: states, settings, tray

Every state ends with a way forward.

- **Offline.** A slim banner under the header: “You’re offline — compiling, chat and publishing wait until Conxa Cloud is back”, with **Try again** and **What still works**. The sidebar footer shows `✕ Offline`; the composer is disabled with its reason; compile cards' **Try again** / **Compile now** are disabled. Recording, Human Edit, local tests and Approve keep working.
- **Engine stopped.** The workspace is replaced by “Conxa’s engine stopped” (workflows are saved on this computer) with **Restart engine** and **Copy diagnostics**; navigation stays visible but dimmed and inert, the inspector is hidden. During the automatic restart the same panel reads “Restarting…”.
- **Sign-in expired during a test.** The test card pauses (▲ “A sign-in expired during the test”): nothing failed in the workflow and no automatic fix is tried; the person signs in again from the group page and tests again. (The mockup resumes by itself after sign-in; Studio does not — see TRD §8.3.)
- **Leaving Human Edit with an unsaved change.** A small confirm: “Save the change to step N?” — **Save and leave**, **Discard**, **Keep editing** (Esc).
- **No access.** "Ask your admin for access" when the person has neither tab; "access removed" when the admin took it away.

**Settings** is a pop-up over the current screen (`/settings` opens it; `components/shell/SettingsDialog.tsx`): Account, Usage (your own, not the company's), Impact, Archived (Unarchive; workflows also offer Delete for good) and About (app and engine version, updates, Replay a demo). Account says whether saved sign-ins are locked to this Windows account.

### 6.1 Runner tray

A native Windows system-tray icon for the standalone scheduler daemon
(`runtime/app/tray_windows.ps1` — PowerShell `NotifyIcon`, no Electron, no npm dependency).
It is deliberately **view-only**: every click writes a command file the daemon consumes, so
there is exactly one writer of scheduler state.

**Right-click menu** (rebuilt each time it opens):

| Item | Behavior |
|---|---|
| Status line (disabled) | "Conxa Runner: running" / "PAUSED" |
| Run now: `<schedule name> (<next run>)` | One per enabled schedule, max 8; fires an ad-hoc run that never disturbs slot bookkeeping |
| Pause / Resume scheduling | Global pause — in-flight runs finish, nothing new starts |
| Open logs folder | `explorer` on `<CONXA_DATA_DIR>/scheduler/logs` |
| Open schedules folder | `explorer` on the schedules directory |
| Quit Conxa Runner | Graceful shutdown via command file |

Double-click opens the logs folder. The tray exits itself when the daemon lock disappears or
goes stale, so it can never outlive its owner. Icon: a blue disc with a white "C", drawn in
code — no .ico asset to ship.

Known gaps (tracked in TODO.md): no per-schedule enable/disable from the menu yet; the status
line does not show the next fire time (state.json carries it; menu text kept short); macOS has
no tray.

---

## 7. Website: public pages

### 7.1 Home (`app/(marketing)/page.tsx`)

Visual first: each section is a short headline and one moving picture. Components are in `src/components/marketing/home/`. Animation is CSS only (`home.css`), wrapped by `HomeMotion`, which adds a "Pause motion" button.

| # | id | Headline | Component |
|---|----|----------|-----------|
| 1 | — | Record a task once. Your AI repeats it. | `home/HomeHero.tsx` (16 s animation: record, five steps, AI repeats) |
| 2 | `film` | See the real app. | `home/HomeFilm.tsx` (the YouTube demo "Conxa Demo: Show it Once", embedded from `youtube-nocookie.com`; plays only when the visitor presses play) |
| 3 | `work` | What do you repeat? | `home/HomeWork.tsx` (four tabs, app-chain pictures) |
| 4 | `trust` | Websites change. Conxa doesn't guess. | `home/HomeTrust.tsx` (three repair scenes, a real quote, three safety scenes) |
| 5 | `compare` | Same steps, every time. | `home/HomeCompare.tsx` (two routes, icon table) |
| 6 | `data` | What leaves your computer. | `home/HomeData.tsx` (build / run switch, fine print folded) |
| 7 | `share` | Update it once. Every computer gets it. | `home/HomeShare.tsx` |
| 8 | `fit` | Will it work for you? | `home/HomeFit.tsx` |
| 9 | `pricing` | Run it as often as you like. | `home/HomePricing.tsx` |
| 10 | `faq` | Questions. | `home/HomeFaq.tsx` (native `<details>`) |
| 11 | `book` | Bring one task you repeat. | `home/HomeCta.tsx` |

**Copy constraints (do not regress):** no SOC 2 / HIPAA / GDPR / ITAR / certification claims; recovery Tier B is described as *assisted*, never "fully autonomous" or "never breaks"; no invented metrics, customer logos, or testimonials; Windows-only runtime, macOS as roadmap. Allowed claims are the shipped ones — local execution, AES-256-GCM sessions in the OS keychain, credentials never in published skills, Ed25519-signed updates, admin-only publishing plus audit log, telemetry limited to event codes, unlimited free executions.

Do not put a dashboard screenshot on the page until its numbers come from real, healthy use.

### 7.2 Docs and policies (`app/(marketing)/docs/`)

`/docs` and `/docs/[slug]`, from typed content in `src/content/publicDocs.ts`: product behaviour, security, privacy, terms, cookies, billing, acceptable use, data processing, support. Also `/robots.txt`, `/sitemap.xml` and `/llms.txt`. No sign-in needed.

### 7.3 Pricing (`app/(marketing)/pricing/page.tsx`)

`PricingTable.tsx` reads `GET /api/v1/subscriptions/plans`, so the page cannot show a limit that is not enforced. Any code that shows a plan limit must turn Enterprise's sentinel values into contract language. A feature a plan does not have gets a muted dash, never a tick. **Do not fork the component**: a second copy drifts from the server.

### 7.4 Download (`/download`)

The Windows app, and the Mac builds when they are published.

---

## 8. Website: admin dashboard

The admin is the only person here. Every screen has loading, empty and error states (error = what failed, the server's reason, "Reference: id" when there is one, and Retry). Status is always an icon plus a word. Confirmations are sentences that name the person, the workflow or group and the number of computers, never a browser dialog.

**Shell (`AppChrome.tsx`).** One sidebar list: Dashboard, Workflows, Approvals, Fleet, Impact, Audit, Usage & billing; the footer account button (initials, name, company) opens Settings. Workflows and Fleet show a small count of things waiting. The top right of every page is only Refresh ("Updated 2 min ago") and the bell. There is no organisation switcher and no avatar menu. On a phone-width screen the same list sits in a sheet. An employee email is sent to `/employee-email`; an unfinished company profile is sent to `/onboarding`.

**Settings (a pop-up, `?settings=account|company|ai|alerts|about`).** Account (name, company, Sign out, Switch company only when there is more than one), Company (read-only, "To change these, write to support"; details and storage behind a fold), AI (whose AI for building and for everyday running; switches; asks before closing with unsaved edits), Alerts (two switches that save on toggle), About. Back and Esc close it.

**Dashboard (`/dashboard`).** Top: one plain sentence ("All good. 1,184 of 1,206 runs this week worked.") with four quiet numbers (Runs, Worked, Needed a person, Failed), each with a small trend and "up/down on the period before", and "Computers online: 12 of 15". Below: **Needs you**, most urgent first. A waiting AI fix is a card with three sentences (what broke, why, how it was fixed), **Deploy fix to n computers** (asks first, then shows Undo for 60 seconds), **See what changed**, **Not now** (hides it for a day). Other rows: a workflow that failed, a run waiting for a person, a version waiting to be released (Release… asks which group when it has none), a sign-in that expired, success under the 95% aim. Range: 7, 30 or 90 days.

**Approvals (`/approvals`).** Left: add a person in three steps (who, what they can do, check and confirm). "Run workflows" and "Build workflows" are two group pickers; a group someone builds is also one they run ("also builds"). The last step reads out exactly what will happen in a sentence. Right: everyone with access, who runs and builds what, and Change access, Remove from company, Resend or Cancel invitation, each confirmed with a sentence. The admin row says "You · Admin".

**Workflows (three levels).** `/workflows`: group cards with a status word; this is the only place groups are created, renamed, deleted and restored. `/workflows/{group}`: the group's workflows as a sortable table, plus "Who can use this group" (let build, stop building, remove, give access). `/workflows/{group}/{workflow}`: header with version, status and one main action (Release… or Review fix), and tabs Overview (four numbers, how it is doing, weakest step, last five runs), Runs (filters live in the address), Steps, Versions & fixes (what changed in plain words, technical detail behind a fold) and Settings (archive and restore). A single run opens at `.../runs/{run}`. Old addresses under `/packages` and `/dashboard/workflows` redirect.

**Fleet (`/fleet?tab=waiting|history|computers`).** Waiting: fix cards you can tick and deploy together, then versions waiting for release. History: every fix and what happened, filters in the address, Undo while it is live. Computers: one list with "used of limit", Sign out this computer; at the limit it says so and links to Change plan.

**Impact (`/impact`).** "Conxa saved your team N hours / ₹X" over the range, where it came from by group or workflow, the sum worked out in one line, "Change the numbers" for the hourly rate, and a list of workflows left out because their by-hand time is unknown.

**Usage & billing (`/usage`, `#usage`, `#billing`).** A strip with plan, renewal date and three meters (AI use, Builds, Computers), then Usage and Billing sections. Cancelling a plan asks in a sentence.

**Sign-up.** `/onboarding` is one form (company, name, phone, position) shown after Clerk sign-up; `/employee-email` is the calm page for an email already used as a Conxa employee, with **Open Conxa** (opens the app; offers the download if it does not open), **Download Conxa** and a **Sign out** link.

### 8.1 Audit (`/audit`)

**Audit filters:** person, workflow, run outcome (any / finished / did not) and from/to dates, applied across the whole trail. Runs show as entries with the person, computer, workflow and failed step. There is no control to edit or delete an entry. The third summary tile is **Failures of a known kind**.

Search, action filter, summary counters and CSV export of the filtered rows, over `GET /api/v1/audit-events`.

### 8.2 Versions

**Popup answers** show as a version *Popup answer from <name>* with one line per answer (what is pressed, what is typed) and the usual Release, Reject and Roll back buttons. Reject asks for a reason. **Healing page, "Are steps coming back unconfirmed?"** (Proof of Done): below the post-step checks, up to six steps that ran but could not be confirmed (or failed) in recent runs, worst first, with the share of runs, last period's share and plain counts. Hidden when every step proves itself.

### 8.3 Pages

```
(protected)/  [requires Clerk auth]
├── /dashboard
├── /workflows
│   └── /workflows/[group]
│       └── /workflows/[group]/[workflow]   (?tab=overview|runs|steps|versions|settings)
│           └── /runs/[runId]
├── /approvals
├── /fleet                                  (?tab=waiting|history|computers)
├── /impact
├── /audit
└── /usage                                  (#usage, #billing)
    (Settings is a pop-up: ?settings=account|company|ai|alerts|about)
    (old /packages, /people, /team, /settings, /billing, /dashboard/* redirect)

/sign-in
/sign-up
/onboarding
/employee-email
```

---

## 9. Known gaps

Work items are in `TODO.md`. Screen-level gaps still open:

- No estimate of how long a first-start download or a build takes.
- No live screenshot of what the recorder just captured.
- No before/after view of a change made by hand in Human Edit, and no comparison of two versions in the app.
- No proxy settings. The sign-in uses a fixed local port range (52741–52750), which some company networks block.
- The runner tray has no per-schedule on/off and does not show the next run time; macOS has no tray.
- The document-acceptance export has no dashboard page (`GET /api/v1/legal/acceptances` only).
