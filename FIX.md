# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Customer installers for Windows and Mac are now built by Conxa, not on your computer — 2026-12-03**
Until now an installer for your customers had to be built on a Windows computer inside Build Studio, so a Mac could not make one and nobody could make a Mac installer at all. Now the company admin types the company name, adds a logo and presses one button in the Conxa dashboard. Conxa builds a Windows installer and a Mac installer in its own secure build system and the admin downloads both from the same page. The signing keys stay with Conxa, and the old way of building on Windows still works for people who want it.
— 2026-12-03

**Build Studio can now run on a Mac — 2026-12-03**
Until now Build Studio only worked on Windows, so a tester with only a Mac could not use it. The app now has a Mac version: the usual keyboard shortcuts such as copy and paste work, the window has the normal Mac buttons, sign-in returns to the app, and shortcut hints say Cmd instead of Ctrl. Saved sign-ins are locked with the Mac's own Keychain, and workflows run with the Mac version of Conxa's engine. Windows works exactly as before, and the Mac build still needs its first test on a real Mac.
— 2026-12-03

**Conxa Execute no longer hides installed workflows — 2026-12-03**
The Conxa Execute chat could say "no skills are installed" even though a workflow was installed and worked from Claude. Execute ran its own second access check against Conxa Cloud, using the installer's display name, which the cloud does not know, so the cloud said "no access" and the workflow was hidden. That extra check is gone: Execute now shows and runs exactly the workflows this computer received, the same way Claude does, and those were already limited to what the person may run when they arrived.
— 2026-12-03

**Running a workflow from Claude is smoother and its answer clearer — 2026-12-03**
When Claude asked to run a workflow by the name it sees in its tool list, Conxa said the workflow did not exist; now either name works. After sign-in, Conxa no longer tells Claude to start the workflow again while it is already starting by itself, so it cannot run twice. Claude can now wait for a run to finish in one request instead of asking every two seconds, the progress reads "step 9 of 9" instead of "step 8 of 9" on the last step, and the final answer says which work was confirmed, such as an upload really landing in Google Drive. A Google Drive upload also no longer loses about 13 seconds searching for the hidden file box it was recorded on.
— 2026-12-03

**Uploads finish about 45 seconds sooner — 2026-12-03**
After a Google Drive upload, the workflow used to wait 45 seconds because Drive leaves a full progress bar on screen after the upload is done. A progress bar that has reached 100% now counts as finished, so the workflow moves on right away. It still waits while the upload is really sending, and it still checks that the file really arrived.
— 2026-12-03

**The tester now proves what works, not only what breaks — 2026-12-03**
The AI tester's instructions now have two kinds of tasks. Six everyday tasks on GitHub, Google Calendar, Google Forms, Wikipedia and Gmail show what Conxa can already do, and nine hard ones on Salesforce, Zoho, ServiceNow, Jira, MakeMyTrip, HubSpot, Notion, Google Sheets and Amazon show where it breaks. The final report now lists both, with proof. The payment-site task was dropped, Salesforce uses our own test account, and Zoho uses its ready-made demo account. The tester may also hand reading jobs to at most three helpers to save effort.
— 2026-12-03

**The tester now checks updates to workflows and who can do what — 2026-12-03**
The AI tester's instructions gained two new parts. The first edits a released workflow, sends out a new version and a brand-new workflow, and checks that every customer's computer picks them up without reinstalling, only after the admin approves. The second gives different people different permissions, removes and restores their access, and checks that nobody can do more than they are allowed to from any app. A missing way to undo a bad release, or to see who changed access, is now reported.
— 2026-12-03

**The tester's step-by-step plan now lives in its own file — 2026-12-03**
The list of tests was moved out of the AI tester's instructions into a separate file. The tester now reads one part at a time, right before doing it, and reads it again if it loses track. This keeps the rules it must always follow in front of it all day and stops it from working from a blurry memory of the plan.
— 2026-12-03

**The tester's tasks now get harder step by step — 2026-12-03**
The tester's fifteen tasks are no longer split into "easy" and "hard". They now climb five levels, from creating a simple GitHub issue up to the hardest business apps, and the tester works through them in order without stopping when one fails. The final report says how far up the levels Conxa got and where it first broke, so we see both what works and where the limit is.
— 2026-12-03

**Installed workflows no longer stay empty when sign-in is required — 2026-12-03**
When a company asks each person to sign in before their workflows download, a freshly installed computer showed no workflows and never offered the sign-in. The computer asked Conxa for a sign-in code using the installer's display name instead of the company's real identity, so Conxa refused. It now uses the company's real identity, so the sign-in page opens and the workflows arrive once the person confirms it.
— 2026-12-03

**The "ask each person to sign in" switch now turns off — 2026-12-03**
On the dashboard's Settings page, clicking the "Ask each person to sign in before their workflows download" tickbox showed "Saved" but nothing changed, so it could never be turned off or on. The page was saving the box's old state instead of the new one. It now saves what you clicked.
— 2026-12-03

**The tester leaves the Enterprise plan alone for now — 2026-12-03**
The AI tester no longer upgrades to the Enterprise plan or checks its extra features, such as your own installer name and icon. It tests only the Trial, Team and Business plans, which are the ones pilot customers will use first.
— 2026-12-03

**A run whose sign-in expired now asks you to sign in again, and Claude stays with Conxa — 2026-12-03**
When Google's saved sign-in ran out halfway through a workflow, Conxa's quick check still said "signed in". So no sign-in screen ever appeared, the workflow restarted on an empty page and failed. Claude then finished the job with its own browser tool instead. Now a sign-in that fails during a run always brings back the sign-in screen, and the workflow starts again from the beginning once you are done. Claude, ChatGPT and other assistants are also told to use only Conxa for Conxa tasks: they ask you to sign in or tell you what went wrong, and never take over with another browser tool.
— 2026-12-03
