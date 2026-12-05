# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Workflows now stay out of your way on a modest computer — 2026-12-05**
Several scheduled jobs starting together could make an ordinary laptop crawl. Runs now give way to whatever you are doing, scheduled jobs take turns one at a time without being dropped, and you are told if one was missed. The nightly check also records how much memory each run used.
— 2026-12-05

**Close matches are now picked safely, and every failure has a name — 2026-12-05**
A list saying "QR Recent" could not be picked by asking for "QR", and failures were hard to count. Conxa now picks a close match only when exactly one fits, never changes a number, insists on the exact name before anything that cannot be undone, and tells you what it picked. Each failed run is also sorted by kind, so the common ones can be fixed first.
— 2026-12-05

**You can now run a workflow for every row of a spreadsheet — 2026-12-05**
Doing the same task fifty times meant filling the form fifty times. You can now pick a spreadsheet, say which column is which, and Conxa checks every row, asks you to confirm the number of runs, then does them one at a time and writes a results file. If Conxa closes part way, no row is ever done twice.
— 2026-12-05

**You can now ask for a workflow in your own words, and schedules really run — 2026-12-05**
Running and scheduling needed the forms, and a scheduled workflow in the installed product never actually started. There is now a chat box that fills in the form for you to confirm, without ever seeing what your runs found, plus a list of schedules you can remove. The scheduling fault is fixed and needs the next engine update to reach computers.
— 2026-12-05

**New plans for putting Conxa on every office laptop — 2026-12-05**
The old plans were built around separate apps and counted seats in a confusing way. The cost sheet now proposes plans priced by the number of computers, with unlimited builders and runs and the admin in charge of everything. It also warns that sign-in currently stops at 20 people per company until an extra service is paid for.
— 2026-12-05

**A run now asks you when a website asks something, and tells you when a scheduled one stops — 2026-12-05**
If a website popped up a question during your run, the run just ended, and a scheduled run could fail without anyone noticing. Now the app shows you the question and continues with your choice, and a scheduled run that stops puts a notice on your computer. Nothing is ever chosen for you.
— 2026-12-05

**The activity history now keeps everything and shows who ran what — 2026-12-05**
The history only held the latest few hundred entries for all companies together, so a busy company could push yours out, and runs did not appear in it. Each company now has its own history that is never trimmed or edited, with every run showing the person, computer, workflow and where it stopped. Your admin can filter it by person, workflow, result and date.
— 2026-12-05

**Your admin can now choose whose AI your company uses — 2026-12-05**
Only large customers could bring their own AI, only one brand of it, and parts of the work still went through Conxa. The admin can now pick, separately for building and for running, either Conxa's AI or the company's own, on any plan. With your own, your computers talk to it directly, and if it fails nothing is quietly sent to Conxa instead.
— 2026-12-05

**The app is now simply called Conxa, and remembers your runs — 2026-12-05**
People who only run workflows had no list of what they had run and no way to sign out. The My workflows page now shows recent runs, the files each one saved and any warnings, and has a sign-out button. The history stays on your computer and does not keep what you typed.
— 2026-12-05

**Running a workflow now stays on your computer — 2026-12-05**
A step that failed could be handed to an AI along with a picture of the page, and usage reports could include page addresses and names from the screen. Now a failed run simply stops and says so, and reports carry only what happened and whether it worked. Nothing you type or see during a run is sent anywhere.
— 2026-12-05

**Customer installers are gone; signing in is now the only way to get workflows — 2026-12-05**
Sharing a workflow used to mean building a setup file for each company and hooking it into a separate AI program. Both are removed, along with the shared company key that came inside that file. Each person now signs in and gets only what their admin lets them run, and taking access away empties their computer.
— 2026-12-05

**The separate Conxa Execute app has been removed — 2026-12-05**
Running workflows used to need a second app next to the one for building them. That second app and its download are gone, because everything now happens in one Conxa app. People have one thing to install and keep up to date.
— 2026-12-05

**Shared workflows now arrive just by signing in — 2026-12-05**
Until now a teammate needed a special installer made for their company to get a workflow. Now they open Conxa, sign in, and find a "My workflows" page with a Run button for everything their admin shared with them. Taking someone's access away also removes the workflows from their computer.
— 2026-12-05

**The local-first plan is rewritten as one consistent document — 2026-12-05**
After several changes in one day, parts of the plan no longer agreed with each other, such as what an uploaded list sends to the AI. The whole plan now tells one story: AI helps teach and prepare, runs happen on the computer, and the admin chooses whose AI is used. Every earlier decision is kept, and the open questions for the owner now include the local AI and uploaded lists.
— 2026-12-05

**The plan: the AI reads an uploaded list, not a fixed matching rule — 2026-12-05**
When someone uploads a file of clients to run a workflow many times, the AI now works out which column goes where, instead of a rule that only matches column names. The person checks the match once, and it is saved for next time. The AI looks only at the column names and a few sample rows, and the rows themselves still run on the person's computer without AI.
— 2026-12-05

**The plan: Conxa installs a small AI for chat on computers with enough memory — 2026-12-05**
When Conxa is set up on a computer with at least 12 GB of memory, it now also installs a small AI that runs chat right on that computer. Computers with less memory skip it and use Conxa's AI or the company's own AI instead, and setup says which one plainly. This keeps chat private on bigger machines without slowing down smaller laptops.
— 2026-12-05

**The admin picks one AI for building and another for running — 2026-12-05**
The plan now says only the admin chooses which AI the company uses, for everyone at once. There are two separate choices: one for building workflows and one for running them, which includes chat and fixing a failed run. A company can, for example, use a strong online AI to build and keep a model on its own machines for daily work, so everyday data never leaves.
— 2026-12-05

**Chat is now a core part of the plan, with the company's choice of AI — 2026-12-05**
The plan used to call chat an optional extra. It now says chat is a core way to use Conxa, and each company picks what powers it: Conxa's own AI, its own AI account, or a model it runs on its own machines. A company that wants nothing to leave its walls can pick its own model, so even chat stays inside.
— 2026-12-05

**The local-first plan now reads as one clear document — 2026-12-05**
The write-up of Conxa's new direction said many things twice, once as the owner's plan and again as advice. It is now one document, about a quarter shorter, where every topic first says what is decided and then what is only suggested. Nothing was dropped, and the open questions for the owner are still listed together at the end.
— 2026-12-05

**The plan: run a workflow for every row of a file, without typing each one — 2026-12-05**
People can upload a spreadsheet and run a workflow once for every row, instead of filling a form again and again. Conxa matches the file's columns by simple rules, asks once, remembers the answer for next time, and gives back a results file. AI helps only when a file is unclear, sees just the column names and a couple of rows, and never runs the workflow itself.
— 2026-12-05

**The plan: Conxa's AI does the work until a company brings its own — 2026-12-05**
Every job that needs AI, from understanding a recording to chat to fixing a failed run, uses Conxa's AI by default. Once a company's admin adds its own AI in the online dashboard, all of those jobs move to the company's AI on every computer, and never quietly switch back. Running a workflow still uses no AI at all.
— 2026-12-05

**The plan keeps chat online, while workflows still run only on your computer — 2026-12-05**
The plan no longer puts a small AI on each laptop for chatting. Chat now runs online, and it is optional: anyone can run a workflow with a Run button and a simple form instead. Chat never sees what a run reads off a page, and a company can send chat to its own AI instead. This also saves about 1 GB of memory on each laptop.
— 2026-12-05

**The plan drops the link to outside AI assistants; companies bring their own AI instead — 2026-12-05**
The plan no longer connects Conxa to Claude Desktop or other AI assistants. Instead, a company's admin can set up the company's own AI model once, and Conxa uses it when a failed run needs fixing. A company with no AI model set up simply records the workflow again.
— 2026-12-05

**The plan now says Conxa must run smoothly on an ordinary laptop while people keep working — 2026-12-05**
Everything in the plan is now designed for a normal laptop with 8 GB of memory. While a workflow runs, the person can keep doing their own work: Conxa stays out of their screen, mouse, keyboard and copied text, and does not slow the computer down. The plan sets memory limits for each part and a nightly test on a real 8 GB laptop.
— 2026-12-05

**The plan now says plainly that self-repair is never complete — 2026-12-05**
Automation works only until the website underneath it changes. The plan now says that Conxa's rules, and even AI, can repair only some of those changes on their own, never all. Conxa will measure and share how much it repairs by itself, and the person fixes the rest in minutes.
— 2026-12-05

**The plan now has one Conxa app, one admin per company, and rules for close matches — 2026-12-05**
The written plan was updated again. Building and running workflows now happen in a single Conxa app, with no separate run app and no special installer for each company. One admin per company approves workflows, gives them to groups such as Sales, and sees who ran what. Conxa grows reliable by adding simple rules, such as picking "QR Recent" when asked for "QR", one level of difficulty at a time.
— 2026-12-05

**The plan now says: AI helps build, but runs stay on your computer — 2026-12-05**
The written plan was updated. Building a workflow may use AI, but running it uses none and stays fully on the customer's computer. When a run fails, the person chooses: let an outside AI finish the run and fix the workflow for everyone, or record it again and send out the new version.
— 2026-12-05

**A written plan for Conxa as private, on-computer automation — 2026-12-05**
The new direction is now written down in plain words: Conxa does easy and medium browser tasks that a person teaches by showing, and the company's data stays on its own computers. The same document lists advice, the places where today's product still sends data out, and six decisions the owner needs to make. Nothing in the product has changed yet.
— 2026-12-05

**Building the Windows installer for a customer works again — 2026-12-05**
Pressing Build Customer Installer failed for Windows because the build machine could not write a special symbol in its progress notes. The notes are now written in a way that machine accepts. This takes effect once the change is saved to the main project.
— 2026-12-05

**Picking people from suggestions and reading numbers are safer — 2026-12-05**
A person picked from a suggestion list is now found by what you typed, and the workflow stops if two match. A number read off a page must still be a number, and you are asked before a value is read purely by its position. New releases show up in the chat app without restarting it.
— 2026-12-05

**Many of the test round's problems are fixed, but not yet released — 2026-12-05**
Buying and cancelling plans, skills from new groups, picking from drop-down lists, one expired sign-in blocking all work, and several confusing screens have been fixed and checked on a test setup. A few items are still open, and nothing reaches customers until it is saved and released.
— 2026-12-05

**The test findings are now sorted, and the next test round looks for easier screens too — 2026-12-05**
The last test round found 37 problems, listed in the order they happened. They are now grouped by how much they block customers, each with a plain line saying what must be seen working before it counts as fixed. The instructions for the next tester also ask for ideas that make the screens simpler for non-technical people without hiding useful detail. None of the 37 problems is fixed yet.
— 2026-12-05
