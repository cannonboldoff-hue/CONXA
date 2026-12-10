# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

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
