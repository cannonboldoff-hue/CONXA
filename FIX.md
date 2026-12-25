# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Conxa no longer keeps quiet when it cannot use a different item each time — 2026-12-25**
You could tell Conxa that an email is different every time, and if it could not build that, it said so once in the chat and still let you approve. A later run then saved the attachment of an older email and looked finished. Now it is a question you must answer before testing or approving: always use the recorded one, or change the workflow. An unrelated change does not make the question go away. It cannot yet pick "the newest one" by itself. This has not been tried in the full app yet.

— 2026-12-25

**A file is no longer lost after a run stops to ask you something — 2026-12-25**
When a run stopped to ask a question and you answered, the next download often never arrived and the run failed after two minutes. The part of the run that was waiting was still taking the file. Now the run that carries on gets it. This has not been tried in the full app yet.

— 2026-12-25

**A changing unread count no longer stops a run — 2026-12-25**
A link such as "Inbox, 6332 unread" was treated as a different link once the number changed, so Conxa asked every time and a scheduled run would stop. Now it knows the link by its address and its visible words, and ignores the count. Buttons that show only a count, such as a notification bell, still ask. This has not been tried in the full app yet.

— 2026-12-25

**A saved file now counts as proof that the download worked — 2026-12-25**
Runs that saved exactly the right file still ended with "Done, please check", so you could not tell a good run from a bad one. Now the saved file itself confirms the click that asked for it. Scheduled runs, which stopped at such a click, can finish too. This has not been tried in the full app yet.

— 2026-12-25

**Answering a question too late is now explained in plain words — 2026-12-25**
If you answered after the run had stopped waiting, it said only that something went wrong. Now it says that it waited too long, that nothing was done after the question, and that you can run it again. If it was waiting for you to do something on the page, it tells you to check the app first. This has not been tried in the full app yet.

— 2026-12-25

**A search is no longer listed as something that may have been saved — 2026-12-25**
After a failed test, Conxa told people to check whether a simple search had been saved. It now leaves out steps that only search or open something, and still lists every step that might have changed your data. This has not been tried in the full app yet.

— 2026-12-25

**Odoo's website now opens in Conxa's browser — 2026-12-25**
Odoo's website would not open while recording, although it opened in ordinary Chrome. Every browser tells a website which languages the person reads. Conxa's browser sent a shorter list than Chrome does, and Odoo's website refused it. Conxa now sends the list the way Chrome does when you record, sign in, test and watch a run, so other websites that refused it for this reason should open too. It opened in a trial of the same browser window; it has not been tried in the full app yet, which must be restarted first.

— 2026-12-25

**Every company now has the Business plan for now — 2026-12-25**
Companies on the trial or a smaller plan could be stopped by its limits. For now everyone using the live Conxa gets everything in Business, at no charge, and nobody is stopped because a trial ran out. Business still has its monthly limits.

— 2026-12-25

**Choosing your own dates for a stock exchange search did not work in a practice run — 2026-12-25**
When asked which dates to use each time, "Dates I give each time" was chosen, but the workflow kept the two recorded dates. So someone could not ask for a different period. This is written down to be fixed; nothing in the app has changed yet.

— 2026-12-25

**A run no longer pulls Conxa in front of what you are doing — 2026-12-25**
If you started a run and went to another program, Conxa could jump in front of it, and what you were typing could land in the wrong place. It happened when the run began and when a website opened a new tab. Now Conxa stays where it is. If a run needs you, its button on the taskbar flashes instead. This has not been tried in the full app yet, and scheduled runs, which use their own window, are still being looked at.

— 2026-12-25

**Slow websites no longer make a click look like it failed — 2026-12-25**
When a link or a Send button led to a page that took about three seconds or more to answer, Conxa stopped and said the click had failed, although the website had received it. Now it waits for the page, up to a minute, and never clicks a second time. This has not been tried in the full app yet.

— 2026-12-25

**Conxa now asks when your words are in a different order from the choice it knows — 2026-12-25**
If you typed "INR to USD" and Conxa only knew "USD to INR" from the recording, it picked that one, which is the opposite. Now it asks you which one you meant and remembers your answer for that workflow. When nobody is watching, it stops. Names and dates written in another order, such as "Sharma Rahul" for "Rahul Sharma", now also ask or stop, so in lists it helps to write them the way the website does. In a group of tick boxes it stops instead of asking. This has not been tried on a live site yet.

— 2026-12-25

**Reports that open in a new tab are now saved as files — 2026-12-25**
Some websites show a report in a new tab instead of downloading it. Conxa treated that as only opening a page, so no file was saved, yet the chat could say it was downloaded. Now Conxa saves the very file the tab shows, while you record and again on every run, without asking the website for it a second time. If it cannot get an exact copy, as with some large PDFs, it saves nothing and says so. A task recorded before this change has to be recorded again. This has not been tried in the full app yet.

— 2026-12-25

**Words you type to prove a task worked are now looked for in the new tab — 2026-12-25**
If the last click opened a new tab, Conxa looked for your words on the old page and the test failed. Now it looks in the new tab first, then on the old page. In a task that repeats for a list, each item uses only the tab its own click opened, never the one left from the item before. Tasks you already made get this too.

— 2026-12-25
