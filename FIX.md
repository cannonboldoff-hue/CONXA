# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Starting a new workflow is now a short chat — 2026-12-08**
You used to set up a group and sign in to every app before you could record anything. Now you type a name, pick who can run it, and a browser opens on the search page. Search for your site, sign in and do the task. Conxa leaves the search out of the workflow, remembers the sign-in for your own testing, and asks a person added to a group to sign in to its apps once.
— 2026-12-08

**Running a workflow is now one simple chat — 2026-12-08**
If your message already has everything, the workflow now starts by itself, and asks only for what is missing. Pressing Run in My workflows opens a chat with the boxes to fill. Anything that cannot be undone still waits for your press.
— 2026-12-08

**A finished run in chat now closes itself — 2026-12-08**
After a run in chat you had to press Done, and nothing stayed behind to say what happened. Now the browser closes by itself and the chat says the workflow finished, with any saved files and notes. A run that fails still stays on screen for you to read.
— 2026-12-08

**Building a new app version is faster and all-or-nothing — 2026-12-08**
Building a new version could publish the Windows app while the Mac app had failed. All checks now run side by side, then all builds side by side, and nothing is published unless all of them pass. This has not yet been tried on a real release.
— 2026-12-08

**A new version of the Conxa app was sent for release — 2026-12-08**
The latest improvements were not yet in the app people download. A new version has been sent to be built, without running the checks first, at the owner's request. From now on the checks run side by side so they finish sooner.
— 2026-12-08

**Raising issues in any repository, and a clearer build chat — 2026-12-08**
A workflow that picked a repository from a short list on the home page failed for any repository not in that list. Conxa now opens the repository by its own address, and when a test fails this way it says so and offers the change. Saying "a list of issues each time" now gets the repeat offered right after the build, without asking for the title twice, and several confusing messages and labels were reworded. This has been checked by automated tests only, not yet by a real run on the website.
— 2026-12-08

**A list of what went wrong while building the "raise a GitHub issue" workflow — 2026-12-08**
A test build of a workflow that raises GitHub issues failed every time, and the chat around it was confusing. The main cause: the person said the repository changes every time, but the step that opens the repository still looked for the old one. All the problems found are now written down in one document, in the order they should be fixed. Nothing in the product has changed yet.
— 2026-12-08

**The simpler workflow plan was rewritten as one clear document — 2026-12-08**
The plan had grown over several edits and was hard to follow. It is now one document in order: how a person creates a workflow, what Conxa does with the recording, how a new person signs in to a group's apps, and what happens when a sign-in runs out during a run. The open questions for the owner are at the end.
— 2026-12-08

**Signing in to a group's apps now happens all at once — 2026-12-08**
The plan had a new person signing in to a group's apps one after another. It now opens every app in its own tab together. Conxa notices when each sign-in worked and closes that tab by itself.
— 2026-12-08

**The plan now covers Google searches, new-person sign-in and expired sign-ins — 2026-12-08**
The plan for simpler workflow creation now says what happens to the Google search the person did at the start: it is removed, and the workflow opens the site directly. It also says a person who joins a group is walked through signing in to each app that group uses, and that a run checks the sign-in first and pauses on the sign-in page if it is needed, even if it ends in the middle of the run. Once the person signs in again, the run carries on.
— 2026-12-08

**Signing in is never repeated by Conxa — 2026-12-08**
The plan for creating a workflow could have been read as Conxa typing the person's sign-in again on every run. It now says plainly that the sign-in steps are never replayed. Conxa only reuses the signed-in state saved on that computer, and if it has expired the person signs in themselves.
— 2026-12-08

**New recordings now start on Google, not a blank page — 2026-12-08**
The plan for creating a workflow opened an empty browser page, which left people unsure what to do first. It now opens Google search, so the person can simply look up the site they need, like they normally would.
— 2026-12-08

**A simpler way to create a workflow is now written down — 2026-12-08**
Creating a workflow took too many steps: set up a group, sign in to each app, and only then record. A new plan describes one chat and one recording instead: name the workflow, sign in and do the task as you normally would, and Conxa separates the sign-in from the task by itself. It is only a plan so far, with a few questions for the owner.
— 2026-12-08

**The product plan now includes connecting companies to each other — 2026-12-08**
Much work between two companies, like a CA firm collecting bills from its clients, still moves by WhatsApp, email and re-typing. The product plan now has a fifth stage where each company's Conxa passes that work directly to the other's, and a person only says yes to what is shared. Each company's data stays on its own computers.
— 2026-12-08

**The product plan now states where Conxa is heading — 2026-12-08**
The product plan listed later stages but not the end goal. It now says it plainly: everything runs on the company's own computers and its own AI, and people are needed only where real thinking is needed. A new fourth stage describes Conxa running the routine work of the back office, with people making the decisions.
— 2026-12-08

**Our market is now stated as the whole market, not just the first customers — 2026-12-08**
The product plan described Conxa's market as Indian accounting firms and stockbrokers, which made a starting point look like the limit. It now says the market is any regulated small or mid-size office doing repetitive browser work that cannot hand its data to an AI company, anywhere in the world. Indian accounting firms and stockbrokers stay as where we start.
— 2026-12-08

**Run what you approved straight from your own chat — 2026-12-08**
After approving a workflow, you could not run it from your chat until your admin released it. You can now run it right away from your chat or its Run button, run it from a list, and schedule it; everyone else still waits for the admin. When the admin releases it, it stays the same single entry and your schedules keep running.
— 2026-12-08

**No more waiting for the summary after a build — 2026-12-08**
After a build, you waited about a minute for a short summary that then often failed to appear, because the AI spent all its room thinking before writing. The first question now shows without waiting for it, and the AI now has much more room and time to finish.
— 2026-12-08

**The AI helper switch is gone from testing — 2026-12-08**
The test box had a switch about the AI helper, which did not fit a product that runs without AI. Tests now run without AI, except for parts you yourself gave to the AI, and the box says so when a workflow has one.
— 2026-12-08

**Clicking a group in the sidebar opens its page — 2026-12-08**
In the Builder tab, group names in the sidebar did nothing when clicked. Clicking a group now opens that group's page, and the little arrow still folds its workflows away.
— 2026-12-08

**Employees can sign out from the website page — 2026-12-08**
The page an employee sees on the website had no way to sign out, so someone who used the wrong email was stuck. It now has a Sign out link under the two buttons.
— 2026-12-08
