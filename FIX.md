# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**A browser page that will not open no longer blocks your next run — 2026-12-30**
If the browser started but its page could not open, Conxa kept waiting for that run to finish. The next runs, scheduled ones too, could then wait up to half an hour. Conxa now lets go at once, tells you what went wrong, and the next run starts straight away.
— 2026-12-30

**A small Conxa icon appears by the clock when you have schedules — 2026-12-30**
Conxa has had this icon for a while, but the file for it was left out of the versions people install. It is now included. From the icon you can see what runs next, run a schedule now, or pause all schedules.
— 2026-12-30

**Stopping a run now stops all of it — 2026-12-30**
A step that was cut off by Stop could wake up later and try to repair itself, after the run had ended. It now stays stopped.
— 2026-12-30

**The part of Conxa that runs your workflows was tidied up inside, and behaves as before — 2026-12-30**
The program that runs your workflows had a few very large files, so fixing one thing risked breaking another. They are now split into small parts, each with one job. The same workflows were run before and after in a test copy of the app, and the results, messages and saved files matched. Nothing you do in Conxa works differently, and it starts as fast as before.
— 2026-12-30
