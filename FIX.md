# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**A new version of the Conxa app can be built again — 2026-12-07**
The last attempt to build the app stopped because one of the automatic checks was out of date. The check was brought up to date. Nothing in the app itself behaves differently because of this.
— 2026-12-07

**"Go to Conxa download" now opens the download page — 2026-12-07**
On the screen shown to invited people, the "Go to Conxa download" button opened the help pages. It now opens the download page, so they can get the app in one click. This takes effect once the website is deployed again.
— 2026-12-07

**People without a company were stuck on the company setup form — 2026-12-07**
An invited person signing in on the website was shown the "Tell us about your company" form, and a new company could not be created from it either. The website was turning back its own questions to the server for anyone without a company. It no longer does, so invited people are told to use the Conxa app. This takes effect once the website is deployed again.
— 2026-12-07

**Invited people are asked for things Conxa does not need — 2026-12-07**
Signing in on the website with an invited email asked for a username, a company name and a picture. These come from two settings in the sign-in service, which still need to be switched off. The website was also changed so that, once they are off, an admin who already has a company is not asked to set it up again.
— 2026-12-07

**A payment waiting for the bank no longer shows an error — 2026-12-07**
Right after a successful payment, Conxa could say the subscription was not active, because the bank had not confirmed it yet. It now says it is waiting for the bank and checks again when you reopen the page. Your plan changes once the bank confirms.
— 2026-12-07

**After paying, you now come back to the Conxa website — 2026-12-07**
At the end of a test payment the browser went to a developer-only address that does not open for anyone else. The server is now told the real website address, which also corrects the links in invite emails. This takes effect once the server is deployed again.
— 2026-12-07

**Choosing a paid plan now opens the payment page — 2026-12-07**
Choosing a plan showed "The plan could not be started" because Conxa was still using the payment company's old system, which turned it away. Plans, add-ons and cancelling now use the current system, and the payment page gets the phone number from your company details. This takes effect once the website and server are deployed again; it has not yet been tried with a real test payment.
— 2026-12-07

**The tiny stray arrows beside the page tabs are gone — 2026-12-07**
On the Fleet page, two small up and down arrows showed next to the row of tabs and did nothing useful. They are removed, on every website page that has the same kind of tabs. This takes effect once the website is deployed again.
— 2026-12-07

**The phone number box on the company form is usable again — 2026-12-07**
The country code list stretched across the whole row and squeezed the phone number box into a sliver. The code list is now small, and the position list says "Founder or Co-Founder" instead of "Owner or partner". This takes effect once the website is deployed again.
— 2026-12-07

**New admins now see the company details form first — 2026-12-07**
Someone signing in for the first time could land on a dashboard full of "We could not load" errors, because the company details were not filled in yet. They are now taken to the company details form, and the dashboard opens after they save it. This takes effect once the website is deployed again.
— 2026-12-07

**The Download page now shows the download buttons to visitors — 2026-12-07**
Anyone who was not signed in saw "Not available right now" on the Download page, so they could not get the app. The page can now fetch the download links without a sign-in. This takes effect once the website is deployed again.
— 2026-12-07

**The home page now says the free trial is 14 days — 2026-12-07**
The website offered 30 days free, but the trial really lasts 14 days. The buttons and plan prices now say 14 days. The "Book a walkthrough" button beside the main headline is also gone.
— 2026-12-07

**There is now a Download page on the Conxa website — 2026-12-07**
People had no easy place to get the Conxa app. The website now has a Download page with the Windows installer and both Mac installers (Apple chip and Intel chip). The home page has a "Download Conxa" button at the top and a line at the bottom saying you can download Conxa for Windows and Mac, and the menu and footer link to the page too.
— 2026-12-07

**The website's Workflows page shows folders again, with no search box — 2026-12-07**
The Workflows page on the Conxa website listed groups as plain boxes with a search box above them. Each group now looks like a folder with its workflow count on the tab, and the search box is gone. Opening, renaming and deleting a group work as before.
— 2026-12-07

**Usage now shows only your own numbers, and there is a new Impact page — 2026-12-07**
In the app's Settings, Usage used to show what the whole company had used. It now shows only the builds and AI credits you used yourself. A new Impact page shows the time your runs saved you (an estimate), how many workflows you ran, and your three most-run workflows. Runs from before this update are not counted in Impact.
— 2026-12-07

**The Report a bug page is bigger and can send a whole workflow — 2026-12-07**
The box for describing the problem is now much larger, and the email box is gone because your sign-in email is used. You can pick a workflow, and everything about it (recording, steps, chats) is sent with the report, but never saved sign-ins. The first click on the button tidies your note into clear sections with AI so you can read and edit it, and the second click sends it.
— 2026-12-07

**The "Pay yearly" switch now changes the prices — 2026-12-07**
On the Billing page, turning on "Pay yearly (2 months free)" did nothing visible, so it looked broken. The plan cards now show the yearly price when it is on, and checkout already charged yearly. The "Metering policy" box now says "What is limited" in plain words. The yearly payment settings for Office and Business were also renamed to match.
— 2026-12-07

**Payment plan settings now use the Office and Business names — 2026-12-07**
The two payment settings for the lowest and highest paid plans still carried the old Starter and Pro names. They are now called Office and Business everywhere, so the settings match the plan names people see. Anyone setting up payments must use the new names.
— 2026-12-07

**AI models are now set up in two groups, not one per plan — 2026-12-07**
Before, each plan needed its own AI model settings, which meant a lot of settings to fill in and keep in step. Now every plan except Enterprise shares one set of models, and Enterprise has its own. Video reading stays the same for everyone, and the step-checking helper is shared except for Enterprise, which can have its own. This means less to set up and fewer ways to get it wrong.
— 2026-12-07

**Subscription plans now match the price list, and a plan that has ended pauses workflows — 2026-12-07**
The plans on the billing page, the pricing page and the help pages were out of date and showed different prices and limits. They now list the five plans (Trial, Office, Company, Business, Enterprise) with the computers, builds and AI credits from the price list, and the "workspace limits" line under each plan is gone. When a company's plan or trial ends, its computers now stop running workflows and schedules until it renews, and nothing is deleted. Your own AI can only be switched on with Business or Enterprise.
— 2026-12-07

**The difficulty charts now use websites you can test on today — 2026-12-07**
The example jobs in both charts were mostly sites we could not safely try, such as tax portals. We swapped them for real sites with free accounts, like GitHub, Google Forms, Google Sheets and a free Salesforce developer account. The break chart also now says how to cause each break on purpose, for example by renaming a field in your own test account. Now every row can be tried, not just read.
— 2026-12-07

**Both difficulty charts now say how much Conxa has built and proven — 2026-12-07**
Each chart now opens with a short table showing, for every difficulty tier, whether Conxa has built it and whether it has been shown to work reliably. Easy and Medium are built and pass on practice sites, but no tier has been measured on real sites yet because the planned nightly check has not been built. The table says so plainly instead of claiming more.
— 2026-12-07

**Both difficulty charts rewritten to work for any tool — 2026-12-07**
The two charts, one for how hard a job is to run and one for how hard a break is to fix, leaned on how Conxa works and on a few countries' websites. We rewrote them so they describe any browser tool and use well-known sites from around the world. Each level now adds exactly one new difficulty to the one before it, so the climb is smooth.
— 2026-12-07

**A second chart sorting website breaks by how hard they are to fix — 2026-12-07**
Some breaks fix themselves in a second, like a button that is slow to turn on. Others need a person, and a few, like a payment that may or may not have gone through, have no safe automatic fix. We wrote a chart with fifteen levels, from "fixed on its own" to "needs the site's own support", and put three real examples in each. It shows which breaks Conxa handles today and where it must stop and tell you instead of guessing.
— 2026-12-07

**The difficulty chart now has a missing step filled in — 2026-12-07**
The chart jumped from "hard but doable" straight to "impossible", with nothing in between. We added a new "Difficult" level for jobs that are tough but possible, such as sites that redesign often or tasks that wait days for an email. We also moved "can this be undone?" into its own separate check, so a simple job is no longer ranked as hard just because it sends something.
— 2026-12-07

**A new chart sorting every kind of web task by difficulty — 2026-12-07**
We had no single place showing how hard different website jobs are. We wrote a chart with twelve levels, from Easy to Complex, and put three real examples in each, such as downloading a report, filing a tax return and booking a train ticket. It shows which jobs Conxa handles today and which, like ones guarded by picture puzzles, are not offered yet. It is a proposal to discuss, not a promise.
— 2026-12-07

**The chat beside Human Edit now opens at its widest — 2026-12-07**
The conversation panel on the Human Edit page started narrow, so messages and cards felt cramped. It now opens at its widest size, and you can still drag it narrower; your own choice is remembered.
— 2026-12-07

**Human Edit now folds the left menu out of the way — 2026-12-07**
The left menu stayed wide while editing a workflow's steps, squeezing the editor. It now shrinks to a thin strip, just as it does when the browser is open, and returns when you leave Human Edit.
— 2026-12-07

**The dashboard now shows its full layout before any runs happen — 2026-12-07**
A new company saw only a short "No runs yet" message on the dashboard, with nothing to show what the page would hold. The health line and the four boxes (Runs, Worked, Needed a person, Failed) now always appear, all at 0, with flat lines that fill in once the team runs a workflow. It makes the page look the same on day one as on day thirty.
— 2026-12-07

**A written plan for a simpler company dashboard — 2026-12-06**
The company dashboard had too many pages, repeated settings and tick boxes that were hard to read. We wrote a plan, not the change itself. The admin sees at a glance how healthy everything is, then what needs them, with a plain "what broke, why, how it was fixed" and one confirmed click to send out a fix. Settings become a pop-up from the bottom left, like the app, and adding a new person becomes a short form.
— 2026-12-06

**The plan now manages access on the group page and gives Impact its own page — 2026-12-06**
In the written plan, who can use a set of workflows is shown and changed on the group's page, because access is given per group and not per workflow. The single-workflow page no longer carries an access panel. Impact is now its own item in the left menu, with a page showing the hours and money Conxa saved, where the saving came from, and how it was worked out.
— 2026-12-06

**The plan now sets who can sign in where, and how access is given — 2026-12-06**
In the written plan, fixes always wait for the admin, and there are no builder seats: the limit is the number of computers. When adding a person, the admin picks two dropdowns, "Run workflows" and "Build workflows", both starting at "None", and chooses groups; with Build on "None" the person never sees the Builder in Conxa. The admin signs up on the website with a required company form, and an email that belongs to an employee cannot sign in or sign up there and must use a different one. Conxa itself opens with a sign-in screen for admins and employees, with email and password or Google.
— 2026-12-06

**The plan now keeps the dashboard short and puts the details in Workflows — 2026-12-06**
In the written plan, the dashboard no longer has a big table of every workflow or an Impact button. To look closer, the admin opens Workflows, picks a group, then picks a workflow. That one clean page shows everything about it: its runs, steps, versions, fixes, impact and settings. Who can use the workflow is shown in a side panel, where access can be taken away.
— 2026-12-06

**The notification bell moved to the company dashboard — 2026-12-06**
The bell used to sit at the top of the Conxa app. Now it lives on the company dashboard, where the admin works. It tells the admin when a workflow is waiting to be released and when an AI fix is waiting for approval, and each line opens the Approvals page. The app no longer shows a bell.
— 2026-12-06

**The chat now tells you where your messages go — 2026-12-06**
Before, the chat box never said which AI reads what you type, and when it could not understand you it gave one vague answer. Now a line under the box says whether your messages go to Conxa's AI, your company's AI or this computer, and that your workflows still run on this computer. If nothing is shared with you yet, or Conxa did not catch which workflow you mean, it now says so plainly. If the AI cannot be reached, that message now stays in the chat instead of vanishing as a pop-up, and chats saved before the two tabs now open as read-only history with a note to start a new chat.
— 2026-12-06

**Conxa now has two tabs: Chat and Builder — 2026-12-06**
Before, everyone saw one long menu, and people who only run workflows had a cut-down screen. Now the left side has a Chat tab (talk to Conxa, your workflows, your schedule) and a Builder tab (make and review workflows), and each person sees only the tabs their admin gave them. Running a workflow now shows what it is doing step by step, and its browser stays open until you press Done. The old Publish page is gone, and there is a bell for things that need you.
— 2026-12-06

**Approving a workflow now sends it to your admin, and chats stay on your computer — 2026-12-06**
Before, you approved a workflow and then had to go to a separate Publish page to send it on. Now pressing Approve does both: it signs the workflow off and sends it to your admin, who still decides when it goes live. If you are offline, Conxa sends it later by itself. Your chats, pins and notifications stay on your own computer, and two workflows in one company can no longer share a name.
— 2026-12-06

**Conxa now asks you when it is not sure which one you meant — 2026-12-06**
If a run reached a list choice or a button that was not exactly what was recorded, for example "QR" when the list only has "QR Recent", or a "Save" button that is now called "Save changes", Conxa used to just pick the nearest one. Now it only goes ahead when it is very sure. Otherwise, if you are watching, it shows the closest choices and lets you pick or stop, and it remembers your answer for next time. If nobody is watching, or it is a step that cannot be undone, it stops and says what it saw instead.
— 2026-12-06

**Lists and the nightly check no longer wait for an answer nobody is there to give — 2026-12-06**
When Conxa ran a list of rows, or the nightly test set, a question could leave a page waiting for 15 minutes while nobody was watching. These runs now stop at once instead, and a list says which row needs your choice so you can run that row by itself and carry on.
— 2026-12-06

**The plan now has a bell for notifications — 2026-12-06**
A bell at the top right of Conxa lists things that need attention, such as a scheduled run waiting for an answer. If a run waits more than an hour, the company admin sees it on the bell in their dashboard. A run nobody answers for 12 hours stops safely, and the bell says so.
— 2026-12-06

**The written plan now follows your latest decisions — 2026-12-06**
The plan now keeps the same footer in both tabs, puts Schedule under My workflows, and moves archived chats and workflows into the Settings pop-up. A finished run keeps its browser open until you press Done, and a list of 50 rows runs all 50 before finishing. A scheduled run that needs you now waits instead of stopping. Everything built or run is written to the audit log, the admin decides who gets Chat and Builder, and a new person is told which apps to sign in to.
— 2026-12-06

**The plan now says what happens each time Conxa starts — 2026-12-06**
We added to the written plan: every time Conxa is opened or restarted it checks for a newer version and brings the person's workflows up to date from the company. If the company is unreachable, Conxa keeps working with what is on the computer. A new version never interrupts a run that is in progress.
— 2026-12-06

**A written plan for the new Conxa look — 2026-12-06**
We wrote down how Conxa should look and work next: a Chat tab for running and scheduling workflows, a Builder tab for recording them, and two saved sign-in sets for each group instead of one per app. Nothing in the app has changed yet. The plan also lists where the new ideas meet existing safety rules and ten questions that need an answer first.
— 2026-12-06

**A button with a different number is no longer clicked by mistake — 2026-12-06**
On a long list Conxa could click "Pick item 2" when you meant "Pick item 27", because one name sits inside the other. It now treats a number as a whole, so it keeps looking for the right item, and stops with a plain "not on the page" if it never shows up. A renamed button is also never taken for another with a different number.
— 2026-12-06

**"Under 10" is no longer mixed up with "Over 10" — 2026-12-06**
When a run picked from a list of choices, signs such as <, >, $, ₹, # and % were ignored, so "<10" could pick ">10" and "C#" could pick "C". Each sign now counts as part of the choice, and if nothing matches exactly Conxa stops and lists the valid choices. This also applies before a step that cannot be undone.
— 2026-12-06

**A finished last click now says "Done" when the page shows the result — 2026-12-06**
After a last click, Conxa sometimes said "couldn't confirm" even though the page clearly showed the result, for example a "Report ready" line. It now says "Done" when the step's own check saw the result or the page visibly changed. A click that only sent a hidden request and showed nothing is still reported as "couldn't confirm".
— 2026-12-06

**The test setup no longer hands out the live company address — 2026-12-06**
When we tested on our own computers, the tool that tells each computer where to fetch workflows could give the real company web address instead of the local test one. The test scripts now always use the local address, and a test settings file now beats the shared one, as intended.
— 2026-12-06

**Plainer words on more screens — 2026-12-06**
The activity history, billing, empty dashboard, Human Edit help, error messages and the Publish page still talked about "skill packs" and "customer machines". They now say workflows and your company. The wording of the terms you accept at sign-up was left alone until the terms themselves are updated.
— 2026-12-06

**Chat no longer offers a schedule for a day that never comes — 2026-12-06**
Asking chat to run something on 31 February showed a confirm card with a hard-to-read schedule, and only failed after you pressed it. Chat now refuses such a day straight away.
— 2026-12-06

**Cookie notices may be accepted, agreements never — 2026-12-06**
When something covered the page, Conxa pressed any "Accept" it knew, even on a page asking you to accept terms of service, and could press a button like "Close account" because it contained the word "Close". Now it first reads the box around the button. It accepts only an ordinary cookie notice, never terms or any other agreement, and closes other pop-ups only with a plain "Close" or "Cancel".
— 2026-12-06

**A renamed button is no longer swapped for a different one — 2026-12-06**
If the button Conxa had learned disappeared, it could click the only other button under the same heading, even "Close my account". It now takes a renamed button only when the new name still shares a word with the old one ("Show details" and "Show all details"), and never one that reads like deleting or paying. Otherwise the run stops and says which step.
— 2026-12-06

**A click that only sent a background request is not called "Done" — 2026-12-06**
After an ordinary last click, a website could send a hidden request and show nothing, and Conxa said "Done". It now says "Done, please check" when you are watching, and stops and alerts when the run was scheduled. Steps that cannot be undone, and steps with their own checks, are judged as before.
— 2026-12-06

**The same list dropped again is not run again — 2026-12-06**
Putting an identical list into a scheduled folder a second time used to report "All finished" although nothing ran. Conxa now runs nothing, tells you plainly that every row had already run, and puts the file away. To run it again, open it in Conxa and choose to start over.
— 2026-12-06

**The video step and the screens speak plainly — 2026-12-06**
On a server without the video service, Conxa kept retrying for a whole day, showing an internal code and no buttons. It now says the service is not set up and offers to try again or record again. The Publish page and the web dashboard also use today's names and plain words, with technical details tucked behind a Details line.
— 2026-12-06

**Schedules for days that never come are refused — 2026-12-06**
You could set a schedule for 31 February, or type a time that makes no sense, and it would simply never run. Conxa now refuses it and says why. Two rules for reading dates and amounts on websites, and for finding a row across pages, were also corrected before they are switched on.
— 2026-12-06

**A repair made by AI cannot slip anything extra in — 2026-12-06**
A repaired workflow sent to the cloud could quietly lose the mark that a step cannot be undone, carry extra settings, or arrive in a shape that would break every computer. The cloud now refuses these and builds the new version from the live one, changing only the repaired steps. Your admin still decides what goes live.
— 2026-12-06

**Clearer reasons when a run stops, and fewer false alarms — 2026-12-06**
An error page saved in place of your file now counts as a failed download, and a box the website quietly rewrote is caught before the last button is pressed. Most runs warned that the website "may have been redesigned" when it had not, and ordinary problems were reported as "Something unexpected went wrong". The warning now appears only when it should, and the message says what actually happened.
— 2026-12-06

**Lists are read exactly as written, or refused — 2026-12-06**
An amount like Rs 4,85,000 could be silently cut to Rs 4, other amounts could change when read, and an old kind of spreadsheet text file came out as nonsense. Conxa now reads rupee amounts correctly, stops with the row number when something does not fit, and keeps formulas in a list from running in the results file. A scheduled list also waits for a file that is still being saved, and tells you which row to check by hand if Conxa closed in the middle of it.
— 2026-12-06

**"Done" is no longer said over an error or a sign-in page — 2026-12-06**
After the last step, a website could show a red "not registered" message, throw you back to its sign-in page or ask for a robot check, and Conxa still reported success. It now looks once more after the last step and stops with the website's own words. Steps that send something also no longer sit for half a minute when the website has already answered.
— 2026-12-06

**Conxa no longer picks a look-alike option — 2026-12-06**
When choosing from a list on a website, Conxa could treat different things as the same: A+ and A-, 500 and -500 or 500.75, "Applicable" and "Not Applicable", or two different words written in Hindi. It now reads signs, decimal points and every language as part of the choice, and never picks an option that says "not" when you did not. If nothing truly matches, it stops and shows you the choices.
— 2026-12-06

**A fresh copy of Conxa's engine can be built again — 2026-12-06**
Three pieces added recently were left off the list of files that go into Conxa's engine, so building a new copy of it failed. They are on the list now, and the everyday tests stop if a file is ever left off again.
— 2026-12-06

**The guides for our coding assistants now describe today's Conxa — 2026-12-06**
The instructions our coding assistants read before every task still described Conxa as a tool for software companies, with a separate run app and a link to outside AI assistants. They now describe what the product plan says: one app for the whole office, no AI while a task runs, data that stays on the company's computers, and asking instead of guessing. This keeps new work in line with what we promise customers. Some broken links to older documents were also fixed.
— 2026-12-06

**Your company can keep its AI key off every computer, and chat can run on the computer itself — 2026-12-06**
Before, a company using its own AI had to hand its secret key to every computer, and chat always had to go over the internet. Now a company can use a gateway so computers only carry a short pass that stops working when someone is removed. Chat can also run on computers with 12 GB of memory or more, with the admin choosing what smaller computers do. The audit page now shows which AI did each job and loads older months only when you ask.
— 2026-12-06

**The product plan now reads in plain business language — 2026-12-06**
The product plan was written for engineers, full of how the software works inside. It now explains, in everyday words, what a customer gets: hours back, data that stays in the office, a fixed price, and control for the admin. The engineer version is kept in the archive.
— 2026-12-06

**Scheduled workflows now start by themselves and take turns with yours — 2026-12-06**
After restarting the computer, scheduled workflows only started once you had opened Conxa, and a scheduled run could start while you were running something yourself. Now the scheduler starts when you sign in to the computer, and every workflow waits for its turn so only one runs at a time. A run that was waiting keeps its place if the computer restarts, and signing out of Conxa stops the scheduler.
— 2026-12-06

**The product plan is now exact, and shows why Conxa wins — 2026-12-06**
The product plan used loose words like "about" and "to confirm", so readers could take it different ways. Every term now has one meaning, every rule and target has an exact number, and each item still waiting for the owner's decision is in one list. A new section lists what makes Conxa different, and a table compares it with AI browser agents, RPA tools and other automation products.
— 2026-12-06

**The product plan now describes the local-first Conxa — 2026-12-06**
The main product plan still described Conxa as a tool for outside AI assistants, with a separate run app and an installer for each company. It has been rewritten around the new direction: one app on every office computer, no AI while a workflow runs, nothing leaving the computer, and Conxa asking when it is unsure. The old plan is kept in the archive for reference.
— 2026-12-06

**Chat now bills as the Running AI, and the website describes one app — 2026-12-06**
The website still talked about a separate installer, Claude Desktop and per-person Execute seats, and chat in the app was billed under an old Execute label. The website, terms and privacy now describe the single Conxa app, chat counts against the shared AI credits with no extra seat, and everyone is asked to accept the new terms once. Downloads are now named Conxa.
— 2026-12-06

**Lists now understand dates and numbers, and can run by themselves — 2026-12-06**
A list could be run row by row, but a date like 03/04/2026 or a number like 1.234,56 could be read the wrong way round, and the list only ran while you sat at the screen. Conxa now asks how the file writes dates and numbers before anything runs, stops at once when a website is down instead of trying three more rows, and can run the newest list in a folder at a time you pick, even when Conxa is closed. If something looks different it stops and tells you why instead of guessing.
— 2026-12-06

**The test plan now checks the new one-app Conxa — 2026-12-06**
The instructions for our testers still described the old product: a separate run app, a per-company installer and Claude Desktop. They now test what we promise today: one app, runs that stay on the computer and use no AI, asking when unsure, the admin's choice of AI, running from a spreadsheet, chat, schedules, and staying light on an ordinary laptop. Testers also measure how often each workflow succeeds and confirm it never does the wrong thing.
— 2026-12-06

**Conxa now asks which one you meant, and tells you when a scheduled run stops — 2026-12-06**
If you asked for "QR" and the website had "QR Recent" and "QR Old", Conxa used to stop with an error. Now, when you are watching, it asks which one you meant, remembers your answer for next time, and says so in the result. It never guesses before something that cannot be undone. A question nobody answers now shows in the history as unanswered, and a scheduled workflow that stops sends you a short email, at most once an hour, which an admin can turn off.
— 2026-12-06

**A repaired step can now be sent back safely — 2026-12-06**
When a website changes and a step breaks, an AI can work out the repair. Until now that repair could never reach anyone else. Now the repair is turned into normal steps by Conxa itself, sent to the cloud as a new version, and checked: only the steps that were repaired may differ, and nothing risky may be added. Your admin approves it, or switches on "Approve AI fixes automatically" for a workflow they trust.
— 2026-12-06

**Conxa now has a nightly report card, and knows more website quirks — 2026-12-06**
To know whether Conxa is getting better, it needs the same set of real workflows run every night and scored. The folder, the sheet to fill in and the nightly scripts for Windows and Mac are now in place, and the score shows five plain numbers, including how often a run did the wrong thing (which must stay at zero). Conxa also learned how to write dates and numbers the way a website expects, find a row on later pages of a table, wait for a page to settle, and say no to cookie banners. The Audit page now shows, week by week, how many problems Conxa already recognises.
— 2026-12-06

**Conxa gives your clipboard back and frees memory sooner — 2026-12-06**
A workflow that copies and pastes text used to leave its text on your computer's clipboard, replacing whatever you had copied. Conxa now remembers what you had copied and puts it back when the run ends. Conxa's background parts also shut down after two quiet minutes instead of five or ten, so a small laptop stays fast, and there is now a small tool to measure how much memory Conxa uses.
— 2026-12-06

**The to-do list now only holds work that fits the new plan — 2026-12-06**
The to-do list still carried work for things we no longer build: the separate run-only app, the per-company installer, the link to outside AI apps, and Conxa deciding things with AI mid-run. About 55 such items were moved to an archive page with the reason for each, and nothing was deleted. The list now starts with the local-first plan, so the next job is easy to see.
— 2026-12-06

**The to-do list was rewritten for the new plan — 2026-12-06**
The to-do list was long, repeated itself and still held work from the old way of building Conxa. It was rewritten as about 70 grouped items that follow the new plan, from the first job to later ideas, and each old item number still appears so it can be found. Work that was already finished was moved to the finished list, and the full old wording was saved in the archive.
— 2026-12-06

**The to-do list is now ordered by when and how badly — 2026-12-06**
The to-do list was grouped by topic, so it was hard to see what must happen first. It is now in tiers: must fix before any pilot customer, should fix before the pilot, checks and polish, then the two groups needed before the public launch, then later ideas. Inside each tier the worst problems come first, and each item shows its topic.
— 2026-12-06

**A second identical button no longer gets clicked by its place — 2026-12-06**
If a page showed two buttons that look exactly the same, Conxa pressed the one in the recorded place and carried on. Now it stops and says it cannot tell them apart, and nothing is pressed. When the two buttons have different names, a watched run now shows both of them to choose from, not just one.
— 2026-12-06

**A small typing slip in a list choice no longer fails the step afterwards — 2026-12-06**
When a run was given a name with one letter missing, such as Maharastra, Conxa picked the right item, Maharashtra, but then checked the box against the misspelt word and failed 15 seconds later. It now checks that the item it picked is the one showing. The run finishes, and the result still says which item it picked.
— 2026-12-06

**A stop message no longer shows the word "undefined" — 2026-12-06**
When a run was given a value that is not in a list, the message started with a confusing "Input undefined". It now just says the value is not one of the choices and lists them.
— 2026-12-06

**When the AI is down, the chat now says so in plain words — 2026-12-06**
If the AI service was not answering, the chat showed a technical message full of internal names. It now says the AI is not answering right now, that nothing was changed, and to try again in a minute. The same goes for the chat in My workflows.
— 2026-12-06

**Conxa now lets go of its helper program two minutes after a run — 2026-12-06**
After a run, Conxa kept a helper program waiting for 16 minutes, even when the run never asked you anything. It now lets go after 2 minutes, and waits longer only while a run is really waiting for you: 15 minutes for a question, the full 30 minutes when you have taken over the page yourself. That keeps a small laptop free for your own work.
— 2026-12-06

**Schedules can now be paused, run on the spot, and start when a new list arrives — 2026-12-06**
On the Schedule page, each schedule now has Run now and Pause or Resume buttons, and a paused one says so. A list can also be set to run whenever a new list shows up in its folder. If that folder has been moved or deleted, the run now stops and tells you, instead of quietly doing nothing.
— 2026-12-06

**Google is now signed in once and shared by every group — 2026-12-06**
Every group now lists Google first, because every group needs it. When you sign in to Google in one group, all your other groups use that same sign-in, so you do not repeat it. A new computer also starts with the same list of apps the company already set up, ready to sign in to.
— 2026-12-06

**The test plan now says which parts of the new shell are built — 2026-12-06**
The checklist used for testing the redesigned app listed several things as missing that now exist, such as saved-status, version lists, the update banner and schedule pause. It now lists what is built and what is still to come, so nobody tests a feature that is not there.
— 2026-12-06

**When a sign-in runs out in the middle of a run you are watching, Conxa now starts over by itself — 2026-12-06**
Before, a run that lost its sign-in halfway just stopped and asked you to run it again. Now, if you are watching and nothing the run did so far changed anything, it opens the sign-in for you and starts again from the top once you are signed in. If something had already been sent or changed, it still stops and tells you, because starting over could repeat it.
— 2026-12-06

**A run that loses its sign-in halfway can now carry on from where it stopped — 2026-12-06**
If you are watching a run and a sign-in runs out after the run has already changed something, starting over would be unsafe, so before it simply stopped. Now the page stays open, you sign in again on it, press Done, and the run carries on at the step it was on. If something that cannot be undone had already happened, it still stops and says so.
— 2026-12-06

**The written guides now describe the new shell — 2026-12-06**
The product guides did not mention saving status, drafts that only their author sees, the test needed before approval, shared Google sign-in, schedule pause, or what happens when a sign-in runs out mid-run. They now do, and they say plainly what is not built yet.
— 2026-12-06

**A scheduled run with no sign-in now waits for you instead of failing — 2026-12-06**
If a scheduled run found that a sign-in was missing, it used to fail and move on. Now nothing runs, you get a notice, the Schedule page says "Waiting for you to sign in", and Conxa tries again every few minutes. After 12 hours with no sign-in it stops and says so. Your bell also tells you when a new workflow is ready or an existing one has a new version.
— 2026-12-06

**A scheduled run that loses its sign-in partway now waits too, when nothing had changed yet — 2026-12-06**
If a sign-in ran out after a scheduled run had started but before it had changed anything, the run used to fail. Now it waits for you to sign in and then starts again from the top. If it had already changed something, it still stops, because starting over could repeat that change and nobody can sign in on a page you cannot see.
— 2026-12-06

**Scheduled runs now use a real window, so you can sign in when one needs you — 2026-12-06**
Scheduled runs used to work in a hidden browser, which made it impossible to help one that lost its sign-in. They now open a normal window, minimized so it does not take over your screen. If a sign-in runs out partway, the window comes forward, you sign in and press Done, and the run carries on where it stopped. It waits up to 12 hours.
— 2026-12-06

**A new notebook for funding and investor questions — 2026-12-06**
Funding forms and investors keep asking the same questions, and answers were being rewritten each time. There is now one document that holds our ready answers, starting with "What is your solution and how does it work". It keeps every answer consistent and free of claims we cannot back up.
— 2026-12-06

**The investor answers are rewritten in plainer words — 2026-12-07**
The ready-made answers for funding forms were a bit stiff and used too much product talk. They are now written so a sharp young reader with no tech background can follow them at once, in three sizes each. This helps us answer investors clearly and the same way every time.
— 2026-12-07

**The company dashboard on the website is rebuilt around what needs you — 2026-12-07**
The old dashboard was a wall of charts and many separate pages. Now the first thing you see is one plain sentence about how your runs went, then a short list of what needs you, such as an AI fix waiting to be deployed. Adding people, groups, computers, fixes, impact and billing each have one clear page, and every action asks first in a sentence that names who and what it affects.
— 2026-12-07

**Behind the new dashboard: the numbers, the fixes and the people lists now work — 2026-12-07**
The website's new pages had nothing to read from. The service behind them now counts how runs went, lists AI fixes waiting for the admin with Deploy, Undo and Not now, shows who runs or builds in each group, and works out hours given back. Adding a person now takes a name and two lists of groups, and the company's limit is on computers, not seats. Nothing goes live without the admin.
— 2026-12-07

**Plans now match the price list, and the app asks you to sign in to the group first — 2026-12-07**
The company plans on the website now follow the new price list: a 14-day trial, then Office, Company, Business and Enterprise, each with its own computers, builds and AI credits. In the app, starting a new workflow first asks you to sign in inside the group, with Google first. If you sign in to an app while recording that the group does not have yet, you are asked to add it before anything else happens. A person whose email is not on any company now sees a clear message.
— 2026-12-07

**Sign-ins are now saved once for the whole computer — 2026-12-07**
Before, every app in every group kept its own saved sign-in, so signing in to Google again and again for each one. Now there is one place for building and one for running, and a Google sign-in made once works for every app. When you run a workflow from Chat and some sign-ins are missing, one tab opens for each app of the group and closes itself when you are signed in.
— 2026-12-07

**Office and Company plans, add-ons, and five plan cards in a row — 2026-12-07**
Office and Company now each have their own price on the payment service, and Company is marked as the one we suggest. You can add extra computers, builds and AI credits as monthly add-ons, and a data privacy add-on that you can pay monthly or yearly. On the Subscription Plans page all five plans now sit in one row with less empty space at the sides.
— 2026-12-07

**"Report a bug" moved from the website into the Conxa app — 2026-12-07**
The "Report a bug" button used to sit at the bottom of the company website's side menu. It now sits at the bottom of the Builder tab in the Conxa app, in the same place, above your name. You describe the problem, add a screenshot or recording if you like, and it goes to the team the same way as before.
— 2026-12-07
