# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Conxa now asks when your words are in a different order from the choice it knows — 2026-12-25**
If you typed "INR to USD" and Conxa only knew "USD to INR" from the recording, it picked that one, which is the opposite. Now it asks you which one you meant and remembers your answer for that workflow. When nobody is watching, it stops. Names and dates written in another order, such as "Sharma Rahul" for "Rahul Sharma", now also ask or stop, so in lists it helps to write them the way the website does. In a group of tick boxes it stops instead of asking. This has not been tried on a live site yet.

— 2026-12-25

**Reports that open in a new tab are now saved as files — 2026-12-25**
Some websites show a report in a new tab instead of downloading it. Conxa treated that as only opening a page, so no file was saved, yet the chat could say it was downloaded. Now Conxa saves the very file the tab shows, while you record and again on every run, without asking the website for it a second time. If it cannot get an exact copy, as with some large PDFs, it saves nothing and says so. A task recorded before this change has to be recorded again. This has not been tried in the full app yet.

— 2026-12-25

**Words you type to prove a task worked are now looked for in the new tab — 2026-12-25**
If the last click opened a new tab, Conxa looked for your words on the old page and the test failed. Now it looks in the new tab first, then on the old page. In a task that repeats for a list, each item uses only the tab its own click opened, never the one left from the item before. Tasks you already made get this too.

— 2026-12-25
