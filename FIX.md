# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Flight dates become a question, and no more hidden "Secret" box — 2026-12-23**
On Google Flights the date box stays empty until you press Done, so Conxa did not notice that a date had been picked and always used the recorded day. It now reads the date shown in the pop-up, so the date can change each run. The same workflow also asked for a "Secret sig" nobody could know, because the site had sent the typed address through a one-time sign-in address; Conxa now opens the address you typed. If a recording starts on a private link, such as a password reset or an invitation, Conxa now stops the build and asks you to record again from an ordinary page of the site. Record the task again to get this; it has not yet been tried on the live site.
— 2026-12-23

**Dates on Google Calendar and Flights are now typed into the date box — 2026-12-23**
Setting a date on these sites used to stop, because the pop-up calendar changes each time the page loads. Conxa now types the date into the box, moves on, and checks the box still shows that exact date; if not, it stops. When a calendar shows the same day number more than once, Conxa now picks the one in the month you asked for, or stops if it cannot tell; before, it could pick the wrong month and say it was done. A box that shows no year only takes dates from today to about 11 months ahead. Record the task again to get this; it has not yet been tried on the live sites.
— 2026-12-23

**A wrong number is no longer read as if it were right, and slow pages are waited for — 2026-12-23**
Sometimes a run copied the wrong number from a page that was still filling in, or a word such as "Details" where a phone number belonged, and said it was done. It now holds on to the value it picked much more reliably and stops if a number was expected and words turn up, though a list that redraws itself at the wrong moment can still shift things. A run also waits longer for a slow app to show its first box; rebuild and approve a task that reads a number to get the new check.
— 2026-12-23

**Finding an issue now works; two Salesforce tasks still do not — 2026-12-23**
We tested three tasks again. Finding an issue on GitHub by its title worked three times in a row. Copying a phone number from a Salesforce account opened the right account but reported the word "Details" as the number and said it was done, and adding leads from a spreadsheet gave up while Salesforce was still loading. Nothing is fixed yet for those two.
— 2026-12-23

**The report export task now works from start to finish — 2026-12-22**
We tested again after the latest fixes. Recording and repeating a fund price history export worked three times in a row with correct files. The GitHub and Salesforce tasks could not finish because those sites asked to sign in again.
— 2026-12-22

**Setting a date on Google Calendar and Flights still stops, and now only stops safely — 2026-12-22**
Setting a date on Google Calendar or Google Flights fails because Conxa points at the date window by a number the page makes up fresh every time it loads. We tried to make Conxa find that window another way, but every version we checked could click the wrong button or the wrong day in some case, so we took it out: a stopped task is better than a wrong date. What changed: if a month or year list cannot be set and the page shows no month to check, Conxa now stops instead of clicking a day in whatever month is showing. Dates on these two sites need a safer way to describe the date window when recording; that is on the to-do list.
— 2026-12-22

**A pick from a list no longer asks for something you made fixed — 2026-12-22**
When you said a value never changes, the step that picks it from a list still waited for an input that no longer existed, and the test stopped saying it was empty. That pick now uses the words you typed, and follows them if you change them later. If it cannot find any words to pick, it now stops and says so instead of clicking the option that was recorded. Build the task again, or answer that question again, to get the fix.
— 2026-12-22

**"Run test" now says why it can't start yet — 2026-12-22**
Pressing "Run test" while Conxa was still writing a reply did nothing you could see. The button now waits, with a short note, until the reply is in and comes back on its own, and the message no longer says "Not yet — ready to test".
— 2026-12-22

**Recording now asks only for your Google sign-in — 2026-12-22**
Starting a recording used to stop if any application of the group was signed out, even one you were about to sign in to anyway. Now only Google must be signed in; any other application that is signed out can be signed in to inside the recording, and Conxa keeps that sign-in for the group. If an application the workflow used is still not signed in when you finish, Conxa says so, and says that testing or running will ask you to sign in first.
— 2026-12-22

**Scheduled tasks start again after a restart, even with two accounts — 2026-12-20**
A second Conxa account on one computer could take over the setting that starts scheduled tasks when you sign in to Windows, and the first account never got it back. Each account now keeps its own, and it is put back every time the scheduler starts.
— 2026-12-20

**Remove is no longer offered when only your admin can do it — 2026-12-20**
Removing an application from a company group seemed to work, then it came back. In company groups the app now says that only your admin can remove it.
— 2026-12-20

**Sign-in messages now say what really happened — 2026-12-20**
A scheduled task that could not start because you were signed out said that earlier steps had already run, when nothing had. A task that signed you in and then stopped with a question said "Not signed in". Both now say the true thing.
— 2026-12-20

**"Always the same" now really means you are not asked again — 2026-12-20**
You could say a value never changes and still be asked to fill it in when testing or running the task. This happened with places, choice buttons and plain date boxes, and with a choice you had already called "always this one". Those are now kept exactly as you recorded them.
— 2026-12-20

**A list now says when it needs you to sign in, and stops if you don't — 2026-12-20**
A list waiting for a website sign-in showed only "0 of 4 finished", and closing the sign-in window just moved it on to the next row. The list screen now says which site to sign in to, and stops right away if the sign-in is not finished or has run out, keeping the other rows for later.
— 2026-12-20

**Lists that had to wait for a sign-in now finish properly — 2026-12-20**
If a row waited for a sign-in and then reached your "check with me first" step, your one yes for the list was not used and the row failed half done. A second refusal after signing in also let the list run on, and a sign-in window that never opened was blamed on you. All three now behave as you would expect.
— 2026-12-20

**A scheduled list no longer uses up rows while you are signed out — 2026-12-20**
If a website sign-in had ended, a list running on its own marked one more row as failed every few minutes without doing it, and sent a notice each time. Now no row is used up when nothing was started, you are told once, and the list carries on after you sign in. A row that was already part-way through is still never repeated, so check that one yourself.
— 2026-12-20

**A clearer reason when a task cannot be scheduled — 2026-12-20**
A task that asks for your yes before a step was refused a schedule with a message about an AI agent and an internal folder name. It now says plainly that someone has to be there to say yes. Which tasks can be scheduled has not changed.
— 2026-12-20

**A searched result and a number on the page are found more reliably — 2026-12-20**
If a result's title had more words than you searched for, the task could not find it again; it now does for the search you recorded, though a different search still stops on some sites. A phone number or a count is now read by the words next to it, such as "Phone number" or "stars", not by the recorded number or its spot on the page, and the task stops instead of reading someone else's. Tasks that read a value need to be recorded again.
— 2026-12-20

**Boxes are now named by their labels — 2026-12-20**
Some boxes were named after their grey example text, or even after the number typed into them, and then the braces around that name were typed into the page. Two lists that both showed "Select" could not be told apart. Conxa now uses the label beside each box and stops rather than type a name it cannot fill; tasks recorded before need to be recorded again.
— 2026-12-20

**Recording no longer invents typing, half dates or short lists — 2026-12-20**
When you picked a city or a date from a list, Conxa also wrote down that you had typed it, and the test then stopped on those extra steps. Typing a year into a date box saved half-typed years like 0002, and a long list kept only its first 60 choices, so a 3 pm start time was missing. Recordings now keep only what you did and the whole list; tasks recorded before need to be recorded again.
— 2026-12-20

**Opening a search result in a new tab now follows what you searched for — 2026-12-20**
If you searched for a customer and opened the result in a new tab, the built task always opened the customer from the recording, whatever name you gave it later. It now clicks the result for the name you ask for and opens that one in a new tab. Tasks recorded this way before need to be recorded again, and the right-click "Open link in new tab" menu still has the old problem.
— 2026-12-20

**Renamed boxes and a number box were tested — 2026-12-20**
On a practice page where one box was renamed, Conxa stopped without touching anything when nobody was watching, and asked which box was meant when someone was. The same check on real websites still waits for the owner to rename a field there. A new fault was found: a number box with no caption was named after the number typed into it, so the next run could not fill it in.
— 2026-12-20

**Running a task from a spreadsheet was tested — 2026-12-20**

Creating one item for every row worked: Conxa checked every row first, asked once, and ran no row twice. But if the site sign-in has run out, the list waits without saying why, and then waits again on the next row. A task that reads a number off a page also lost it on a second page. These are noted to be fixed; nothing in the app has changed.
— 2026-12-20

**Finding one item among many did not work yet — 2026-12-20**

Two more tasks were tried: finding one issue on a large project site and copying a phone number from a customer record. Neither got through its test: Conxa could not find the searched result again, and for a record opened in a new tab it would always open the same one. These are noted to be fixed; nothing in the app has changed.
— 2026-12-20

**First tests of medium-difficulty tasks found faults in recording dates and lists — 2026-12-20**

We tried three tasks with calendars, suggestion lists and date ranges, and none got through its test yet. Conxa sometimes writes down things the page filled in as if you had typed them, cuts long drop-down lists short, and gets confused by half-typed years. These are noted to be fixed; nothing in the app has changed.
— 2026-12-20

**The coding assistant asks for a second opinion only on hard jobs — 2026-12-20**

The assistant that builds Conxa was asking a stronger reviewer about almost every request, which is slow and costs more. It now does that only when a job is difficult. Nothing changes in the app you use.
— 2026-12-20

**Signing in while recording now teaches Conxa what signed in looks like — 2026-12-20**

When you signed in during a recording, Conxa only studied the site’s sign-in page, not the page you reached afterwards. On sites like HubSpot it learned nothing, so a later run could sit waiting even after you had signed in. It now studies the first page you reach after signing in, one for each website, so two sign-ins in one recording both count. It also does this for sites you had already connected, so recording again is enough and there is no extra button to press.
— 2026-12-20

**“No, just go ahead” now means it — 2026-12-20**

You could tell Conxa not to ask before a step that can’t be undone, and it still asked whenever you were watching the run. Now it goes ahead on that step, for everyone who runs the workflow. Rebuild and approve a workflow once for this to apply.
— 2026-12-20

**A run now asks you to sign in instead of failing — 2026-12-20**

Conxa could think you were signed in to a site for running because you had signed in while building, then fail halfway on the site's sign-in page. Now it asks you to sign in first, and it recognises the sign-in page even when the site moves you to a slightly different web address. Rebuild a workflow once to get the second part.
— 2026-12-20

**One website no longer shows up as two sign-ins — 2026-12-20**

Some sites, like HubSpot, send you to a second web address while you sign in, and Conxa listed each address as a separate app to sign in to. Now one website is one entry. Sign-in lists are shorter and you are not asked twice.
— 2026-12-20

**Signing in while building no longer signs you in for running — 2026-12-20**

Approving a workflow quietly copied every sign-in you had used while building into the place your runs use. Now the two stay apart, so your first run asks you to sign in once. Sign-ins you made only for running are no longer at risk of being replaced.
— 2026-12-20

**A hint under a box is no longer taken for the app saying no — 2026-12-20**

A test that failed on a form with a small hint such as “Must be 10 characters” was reported as the website rejecting your value. Now only a real message from the website about that value counts. The button to fix the step by hand also stays on that card.

— 2026-12-20

**One AI model for everything — 2026-12-20**

Conxa still carried settings for a separate text-only AI and a separate picture-reading AI, although it uses one AI that does both. Those leftovers are gone, and a company connecting its own AI now enters just one model name. This makes setup simpler and means screenshots always reach an AI that can see them.
— 2026-12-20

**A long list read by a run was cut short — 2026-12-23**
When a run had to wait, for example for you to sign in, only the first few lines of what it read were kept. The whole list is now kept.
— 2026-12-23

**The way fixes are checked and made was changed — 2026-12-23**

One helper now only tests and reports problems. A stronger one studies each problem, plans the fix and makes it, and the first kind then tests again.

— 2026-12-23
