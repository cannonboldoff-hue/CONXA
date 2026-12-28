# Simple Workflow Creation: one chat, one recording

Status: built in part, 2026-12-08. It replaces the "set up the group, sign in to every app, then record" flow in `App-Flow.md`.

Owner decisions (2026-12-08): sign-in cut found by code only, no model; unattended runs keep today's 12-hour wait (not "stop"); the group is picked in the first chat, before recording; name stays unique per company.

**Built:** chat start on the Google page with no sign-in gate (`NewWorkflowPage.tsx`, "More options" keeps the full form); Google search removed at compile (`conxa_compile/search_hop.py`, checked on a live recording); a site signed in to while recording joins the group with its own saved sign-in and a learned check (`recorded_sign_ins.py`, wired in `workflow_flow.py`); a second sign-in wall at the same step fails a resumed run (`runtime/app/server.js`); onboarding: a bell note and a page that signs in to each app of a group (`group_sign_ins.py`, `GroupSignInPage.tsx`).

**Not built yet:** the "Was this where you finished signing in?" question (an app whose check could not be learned is kept on the person's word instead); the "Needs a signed-in GitHub account" line on the workflow screen; auto-resume when the sign-in is detected (the Done button still resumes); parking at the failed step instead of restarting from the top; a question when a search has no clicked result; the "replace the check?" question when a group already has one for that app. The sign-in half of recording (learn the check, save the cookies) and the onboarding page are covered by unit tests only: they were not run live because they need a real account and a second person.

## 1. Problem

Today a person must set up a group, connect each app, sign in to each app, and only then record. That is four stops before the first click of the real task. A non-technical person gives up here. Sign-in is also a separate chore, although in real life a person signs in and does the task in one sitting.

## 2. The idea

Creating a workflow is one conversation and one recording. The person does it the way they would do it by hand: search for the site, sign in, do the task. Afterwards Conxa works out three things by itself:

- which part was only "getting to the site" (removed),
- which part was "signing in" (turned into a short description of the app, never replayed),
- which part was "the task" (the workflow).

At run time Conxa never signs anyone in. It checks that the person is signed in, and if not, it waits for the person to do it.

## 3. Creating a workflow

1. The person clicks **New workflow**.
2. A chat message appears: "Hi, {name}! What should we call this workflow?"
3. The person types a name. Conxa checks it against the company's existing workflows (same company; case and spacing ignored).
   - Taken: "That name is already used. Please pick a different one." Ask again.
   - Free: go on.
4. The browser panel opens on the Google search page and recording starts. There is no group page and no sign-in step first.
5. The person searches for the site (for example GitHub), clicks a result, signs in, then does the task (for example, raises an issue in a private repo).
6. The person clicks **Finish and save**.
7. Conxa compiles the recording (§4).
8. The workflow screen shows only the task steps, as it does today. A single line says which apps it needs: "Needs a signed-in GitHub account".
9. Conxa asks which group this workflow belongs to ("Who should be able to run this?"). The author picks from the groups they can build in. The app's sign-in description (§4.3) is attached to that group.

## 4. What compile does

Compile runs on the author's computer, as today. The cloud does not compile.

### 4.1 Remove the Google search

Google is only a way to reach a site. Code finds the search steps (a search results page, the person typing in its search box, then clicking a result) and drops them. The click on the result becomes the first step: open the address where that click went. If the person typed an address straight into the address bar, there is nothing to drop. If a search is not followed by a clicked result, nothing is removed and the author is asked.

The first step still comes from something the person did (the click), so "a step comes only from something the person did" holds. Search steps are removed by what they are (a search engine's results), not by a list of sites.

### 4.2 Split sign-in from the task

- **Sign-in part:** open the login page, type user name, type password, one-time code, "stay signed in".
- **Task part:** everything after the person is signed in.

The model labels which events are sign-in (meaning only, like the second opinion). Code then enforces the cut: the boundary is one point in time; every event before it is sign-in, every event after it is task. If the model is unsure, Conxa asks the author: "Was this where you finished signing in?"

The model never writes a selector. The sign-in part is dropped from the workflow and is never run.

### 4.3 Extract the sign-in description of each app

For every app the person signed in to, compile writes a small description. It holds no secret.

- **Application name** (plain, such as "GitHub").
- **Sign-in page:** the address of its login page.
- **Signed-in check:** one page that only a signed-in person can open (the authenticated page, for example the account home), and what that page contains when the person is signed in (a word or element the login page lacks). It is learned the way `learn_auth` does today: the page seen signed in against the page seen signed out; only signals that differ are kept.

The description travels with the workflow to every computer in the group.

### 4.4 Save the author's own signed-in state

At the end of the sign-in part, Conxa saves the browser's signed-in state on the author's computer, so the author can test straight away. This is the app's existing saved sign-in. It stays on that computer.

## 5. Sign-in is never replayed

The recorded sign-in steps are never run again. They are used once, to learn the description (§4.3) and to capture the author's signed-in state. After that they are dropped.

- At run time Conxa loads the computer's saved signed-in state and runs the signed-in check. Nothing is clicked or typed.
- If there is no saved state, or the check fails, Conxa stops and lets the person sign in themselves (§7). Conxa never types a password for anyone.
- No password or code is stored in a workflow or its package.
- One-time codes and captchas are never replayed. The saved state carries their result.

## 6. A new person gets a group: the onboarding chat

Being added to a group always starts an onboarding chat before the person can run anything from it.

1. The chat names the group and lists every app its workflows use: "This group uses GitHub, Gmail and the GST portal. Please sign in to each one."
2. It opens every app's sign-in page (§4.3) at once, each in its own tab in the browser panel, named after the app. The person signs in on each tab in any order.
3. Conxa watches every tab. When the signed-in check passes for an app, Conxa saves that app's signed-in state on this computer and closes that tab by itself. The chat ticks the app off ("GitHub done"). There is no "I'm signed in" button; a person can still cancel a tab.
4. When every tab has closed: "You're all set." The group's workflows become runnable on this computer.
5. A tab the person closes or cancels, or a check that never passes, leaves that app marked "Not signed in". It can be opened again from the chat. Workflows that need it cannot run until it is done.

The app list is the union of the sign-in descriptions of every workflow in the group. It is rebuilt when a workflow is released to the group or removed. When a new app appears, people already in the group get the same chat for that app: "A new app was added to this group: please sign in to Slack."

Each computer holds its own saved sign-ins. They never sync.

## 7. Sign-in at run time

### Before a run starts (every run, every workflow)

1. Conxa loads the app's saved sign-in, opens the signed-in check page and looks for what it knows should be there.
2. Found: the run starts.
3. Not found, or no saved sign-in: Conxa opens the app's sign-in page and **pauses there**: "Please sign in to GitHub to continue."
4. When the person finishes, Conxa runs the check again. If it passes, the run starts. If not, it keeps waiting ("Not signed in yet"); the person can cancel.

### In the middle of a run

1. A step goes to an authenticated page and the site sends the browser to the sign-in page instead. Conxa recognises this from the app's description (§4.3): the page is the sign-in page, or the signed-in signals are gone.
2. It treats this as "sign-in needed", not as a failed step. It pauses, tells the person, and shows the sign-in page.
3. The person signs in. Conxa runs the check, returns to the tab the step was recorded on (a step runs only on its own tab, as today), and **runs the same step again**. The run carries on from there.
4. The run keeps its place, its inputs and what it has read so far.

### Who is watching decides

This is the existing rule "ask if watched, stop if not".

| Run | Sign-in needed before or during the run |
|---|---|
| A person started it in the app | Pause, show the sign-in page, resume after sign-in |
| Scheduled, triggered or unattended | Stop cleanly and alert on that computer. Never wait forever. |
| List run | The row in progress is checked first (a row is never run twice). If the sign-in ended before that row's first step acted, the row resumes; otherwise the row is stopped and marked, and the person decides |

### Safety limits

- Resume re-runs only a step that had not yet done anything. If a step may already have acted (a click on Submit, then the redirect), Conxa does not guess: it stops and asks the person.
- A sign-in redirect is the one case that pauses instead of ending the run. A real app fault (offline, 4xx/5xx, alert, invalid field) still ends the run first.
- No AI is used. The check and the pause are coded rules.
- If the sign-in page appears twice for the same step, the run fails, so a wrong password cannot loop forever.

## 8. Rules this must keep

- A step comes only from something the person did.
- Saved sign-ins, credentials and storageState never enter build output or sync (`skill_package_builder.py`, `studio_sync_files.py`). The sign-in description (§4.3) holds none, so it may travel.
- A group is the unit of sign-in (`TRD` §5.3). If the group already has a description for an app, a new one replaces it only after the author says yes.
- Only the admin makes groups. There is no "create group" in this flow.
- Every question compile asks must be answered, including "Was this where you finished signing in?"
- Nothing is released without the admin. The flow ends at "submitted", as today.
- No AI while a task runs. The split happens at compile only.
- Default wording stays plain: no "storageState", "selector" or "auth definition" on screen.
- Depth stays available: a technical person can open details, see the sign-in part and move the cut point.

## 9. Cases to handle

- **Already signed in when recording starts.** The browser starts clean, so the person must sign in. If the site still shows signed-in (for example company single sign-on), there is no sign-in part and the workflow says "No sign-in needed".
- **More than one app.** Two sign-ins in one recording (Google, then GitHub) give two descriptions, and two tabs in the onboarding chat.
- **Sign-in in the middle of recording.** The session expires and the person signs in again. The later sign-in wins.
- **Name check race.** Two authors pick the same free name at once. The check runs again at save; the second author is asked for a new name.
- **Practice demo.** Keeps its fixed stored answers. This flow does not change it.
- **Discard.** Cancelling a recording deletes the saved sign-in captured during it.

## 10. What changes in the product

- New workflow opens a chat first (renderer conversation panel), not the group page.
- The recording dialog no longer requires every app of a group to be signed in first (replaces the AUTH-14 and AUTH-16 pre-flight for this path).
- Compile gains Google-search removal (§4.1), the sign-in/task split (§4.2) and the sign-in description (§4.3).
- Joining a group, or a new app appearing in one, starts the onboarding chat (§6).
- The runtime gets a pre-run signed-in check and a mid-run "landed on the sign-in page" detector that pauses and resumes the step. Today `run.js` fault handling ends the run; a sign-in redirect becomes its own case.
- The group page keeps manual sign-in for repairs.
- Docs to update when built: `App-Flow.md`, `TRD.md` §5.3, `UI-UX-Brief.md`, `Backend-Schema.md` if a field is added.

## 11. Open questions for the owner

1. Name uniqueness: per company, or per group? "The database" suggests per company.
2. When the author picks a group that already has a different account for the same app (for example another GitHub user), do we keep one description per app per group and ask before replacing?
3. If the model cannot find the sign-in boundary and the author is unsure too, may Conxa fall back to "nothing is sign-in" and require a manual sign-in from the group?
4. A step that may already have acted always stops and asks and is never auto-resumed. Is that right?
5. Unattended runs stop and alert on a sign-in problem. Is that right, or should they wait for the person for a while?
6. May the sign-in description (name, login address, signed-in check) sync with the workflow? It holds no secret, so the proposal is yes.
