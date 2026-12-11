# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The latest round of testing found problems, and most are fixed — 2026-12-11**
A task that waited for a sign-in and then stopped at a question could block every later task until you restarted Conxa. It now frees itself. A heading with the right words is no longer called "only the heading", a date that changes each time now becomes a box you fill in, and a list keeps going when you leave its page. An approved task now stays approved after a later test fails, and the website says "No runs yet" instead of "Healthy" for a task that has not run. The release box now shows what changed, the audit page loads faster, and a confirm question warns that a site may change a typed name.
— 2026-12-11

**The tester now sets up the three changed tasks — 2026-12-11**
Three saved tasks need to be taught again before the latest fixes can be tried. The testing checklist now has the tester do this first, so you do not have to.
— 2026-12-11

**A new checklist for the next round of testing — 2026-12-11**
The testing checklist now covers the latest fixes, so each one gets tried for real before customers rely on it. It starts with the problems that matter most, like wrong results and schedules that did not run.
— 2026-12-11

**Conxa could get stuck on "Setting up" after an update — 2026-12-11**
After an update, Conxa could stay on the setup screen at 67% and never open. Closing it and opening it again gets you in. The cause is fixed and will arrive with the next app download.
— 2026-12-11

**The latest fixes are being sent out as a new version — 2026-12-11**
The fixes below have been sent out for release. Most of them reach your computer by themselves, and the rest arrive with the new app download once it is switched on.
— 2026-12-11

**A missing banner no longer has to stop your whole task — 2026-12-11**
If something Conxa expected to close is not on the page, it now asks whether to skip it and carry on. It remembers your yes, and your admin can share it with everyone.
— 2026-12-11

**Conxa no longer says "finished" when it got nothing, or gets stuck — 2026-12-11**
A task that only read a heading now says so, schedules run again and say why when they don't, and saying "No, stop here" no longer blocks your next task.
— 2026-12-11

**Lists give you back the answers — 2026-12-11**
The results file from a list now shows what was found for each row, or says in plain words why a row did not work. The admin's website also counts and names runs more accurately.
— 2026-12-11

**New versions for Windows and Mac are now prepared at the same time — 2026-12-11**
Before, the Mac version waited for the Windows one to finish, so a new release took longer. Now both are built side by side and go out together, only when both pass their checks.
— 2026-12-11

**Today's improvements are on their way to your computer — 2026-12-11**
The popup improvements below, along with the other fixes made today, have been sent out as a new version. Conxa picks up most of it by itself; the app itself updates once the new download is switched on.
— 2026-12-11

**A popup answer your admin says no to is now forgotten — 2026-12-11**
Before, if the admin rejected or undid a popup answer, the computer that gave it kept using it anyway. Now that computer forgets it the next time it syncs, and asks again if the popup shows up.
— 2026-12-11

**A popup answer from an everyday run can now go to everyone — 2026-12-11**
Before, when you answered a surprise popup while doing your normal work, only your computer remembered it. Now it is also sent to your admin, who sees which button will be pressed and what will be typed. If the admin approves, it becomes a new version that everyone gets, and it can be rolled back like any other.
— 2026-12-11

**A popup answer given while testing now reaches the new version — 2026-12-11**
If you answered a popup during a test and then pressed Approve, the new version could be sent without your answer, so other people would be asked again. The workflow is now prepared again right after your answer, so what you approve is what they get.
— 2026-12-11

**Conxa remembers how you answered a surprise popup — 2026-12-11**
A popup that shows up only sometimes used to stop a run or ask the same question every time. Now you answer once, including typing into the popup if it asks, and Conxa does the same next time and then carries on with the step. It never repeats anything that deletes, pays or sends.
— 2026-12-11

**Run starts at once, and runs say what they used — 2026-12-11**
Pressing Run on a workflow in My workflows used to open a chat and wait for one more press even when "Auto approve" was on and nothing was missing. It now starts by itself in that case. The card that asks "should it go ahead?" and the finished message now list what the run used, such as the repository name, and a run stops before that question when the page already says the name is taken.
— 2026-12-11

**Failure messages are plainer, and your admin's release shows in the bell — 2026-12-11**
A paused test card could show a long raw error cut in the middle of a word. It now shows one plain sentence that ends at a whole word. A new recording no longer says it started on Google before you opened your own page, and when your admin releases something you approved, the bell tells you.
— 2026-12-11

**Closing a sign-in window no longer locks the app — 2026-12-11**
After opening a sign-in window from My applications and closing it, every run said "Another workflow is running" for many minutes until Conxa was restarted. Closing the window now ends the wait at once, and if something is still waiting for a sign-in, the message says so in plain words.
— 2026-12-11

**A table cell is read by its column, and the row can follow a name you type — 2026-12-11**
When you read one cell of a table, Conxa named it after something unrelated on the page and remembered only its place, so a re-sorted table gave the wrong person's value. It now names the value after its column, finds the row by another cell in it, and asks whether it should always be that row or the row for a name you type each time. If no row, or more than one row, shows the name, it stops instead of guessing.
— 2026-12-11

**Reading a list gives the whole list — 2026-12-11**
Reading one search result (such as the first repository) returned only that single item, even though you wanted the top results. Conxa now asks "I meant the whole list" and, when you say yes, reads every item of the list whatever you search for.
— 2026-12-11

**"Approved" no longer says "waiting for release" when your admin never got it — 2026-12-11**
A workflow could show "Approved · waiting for release" even though it had never reached the admin, so the admin saw nothing to release. After a sync, Conxa now says it is not with your admin yet and tells you to test it again and approve to send it.
— 2026-12-11

**Chat finds a workflow by its exact name, and a search box no longer asks for approval — 2026-12-11**
Typing a workflow's exact name sometimes got "I did not catch which workflow you mean", especially with a spreadsheet attached. Conxa now matches an exact name itself. A Search button on a search box is no longer treated as a step that cannot be undone, so it stops asking "Should someone approve it before it happens?". The Run now button also says which box to fill in when one is empty.
— 2026-12-11

**Smaller fixes on the dashboard and in the app — 2026-12-11**
A workflow where nothing ever worked no longer shows as "Healthy". The release box on the admin home now says how many people get the workflow, the old /dashboard/people and /dashboard/audit addresses now open the right pages, the audit percentage reads more clearly, and after you approve a result you checked by hand the "couldn't confirm" note no longer sits beside "Approved". A result that repeats its own name shows once, and Conxa comes back to the front after you pick a file.
— 2026-12-11

**A run that does not finish now says why — 2026-12-11**
When a run could not start or stopped early, the card said only "Didn't finish" with nothing to read, and the admin's audit showed no line for it. The card now always gives a reason and what to try next, and a run that never started still leaves a line in the audit. A run that has finished no longer blocks the next one, and a "Starting…" note shows while Run again gets going.
— 2026-12-11

**Confirm questions read once, and answers read as words — 2026-12-11**
Before a step that cannot be undone, the card could ask "Should it go ahead?. Go ahead?", and the step list showed the same "Confirm before…" twice. A click on "Yes" could also be lost if it came while the card was still drawing. The question now appears once, the old line goes when you answer, and the answer buttons take the click straight away. Results also no longer show raw text like {"confirmed":true}; your own "yes" is simply not listed as a result.
— 2026-12-11

**Your own popup answer is no longer recorded as the assistant's — 2026-12-11**
When you clicked an answer on a popup during a run, the run history said "answered by the assistant". It now says it was you, which is true and matches what a test already did.
— 2026-12-11

**A workflow you typed success words for can now reach your admin — 2026-12-11**
When you described how to tell a "Create" step worked, such as "Created Task", Conxa still did not count it as proof, so the workflow showed "Approved" but was never sent to the admin and kept retrying. Your words now count as that step's proof. If a step that cannot be undone still has no proof, Approve says so up front and tells you what to answer.
— 2026-12-11

**The progress panel matches the chat after a test or a Discard — 2026-12-11**
After a test that ran but could not be proven, the side panel still said "Not tested yet" while the chat said the test had finished. After Discard it kept showing "Ready to compile" for a recording that was gone. Both now show the true state. Conxa also warns you, once, when a site you are recording asks whether you are a person.
— 2026-12-11

**Recording lists and step names are tidier — 2026-12-11**
The same page could be listed three times in a row while recording, long step names were cut off in the middle of a bracket, and a new workflow kept showing Google as its starting page. Repeats now show once, long names end at a whole word with "…", and the starting page is where your recording really began. A missing summary of what was built now also gives a reason.
— 2026-12-11

**Cookie and notice banners are asked about, and a searched item's row follows what you type — 2026-12-11**
A banner button such as "Only necessary" or "Dismiss" was not recognised, so a run failed when the banner was missing; Conxa now asks whether it should be skipped when it is not there. When you search for something and then open a link inside its result row, that row is now found from what you type, not from the one you recorded. A read that named an item twice, such as "Markdown it markdown it", is named once.
— 2026-12-11

**The admin dashboard tells the truth about health — 2026-12-11**
A workflow with two runs and none that worked was still shown as "Healthy", the top of the page said "Trouble" and "Nothing needs you" together, and one number showed "1%" when it meant everything worked. Such a workflow now shows as failing, a low success rate always gives the admin something to look at, and the percentages are right. The release box says how many people will get the workflow, the audit explains who an unnamed computer is, and the sidebar shows which dashboard release you are on.
— 2026-12-11

**Names, sync and applications are steadier — 2026-12-11**
Your name differed between the sidebar and Settings; both now show the name your company holds. "Sync now" no longer needs two presses to bring in a new workflow, and it says so if Conxa is busy with a run. My applications now remembers the last answer after a restart instead of showing "Not checked", and a workflow your admin archived now says so rather than "waiting for release". The About text now states what Conxa does.
— 2026-12-11

**The live test plan now covers medium-level tasks too — 2026-12-11**
The retest plan only checked easy, one-page tasks. It now also tests medium ones: several pages or tabs, finding the right person in a table, calendars and lists, and running one task for every row of a spreadsheet. It checks above all that Conxa never reads or changes the wrong row, and that no spreadsheet row ever runs twice. The plan ends with a separate yes or no on whether the medium level is ready for the first paying customers.
— 2026-12-11

**The live test plan is rewritten for the third round — 2026-12-11**
The last test round found five new serious problems and ran out of time before it could test most of the medium-level tasks. The plan now starts with those problems, quickly re-checks what was already fixed, and tests the "right button on the wrong row" cases early so time cannot run out before them. It also says that a medium level with most checks never run counts as not ready.
— 2026-12-11

**Buttons no longer jump while a list runs — 2026-12-12**
When you ran a list of names, the page next to the browser window kept getting wider and narrower after every row, and the Stop button moved around. Now the browser window stays open for the whole list, so the page changes size once at the start and once at the end. That makes it safe to press Stop in the middle of a list.
— 2026-12-12

**Recording window opens in seconds, not minutes — 2026-12-12**
When you pressed record, the browser first visited every site you had signed in to, one after another, before showing your start page. With several sites saved that took a minute or more and flashed pages like your Google account. Now your saved sign-ins are applied without visiting those sites, and the start page showed up in about 2 seconds in our check.
— 2026-12-12

**You are told when a workflow does not read its result — 2026-12-12**
A workflow that creates something, like a ticket, could say "finished" without ever showing the ticket number. Now, when you start testing such a workflow, Conxa tells you plainly that the result is not read and how to add it. It is only a note: it never stops you from testing or approving.
— 2026-12-12
