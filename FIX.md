# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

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
