# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The part of Conxa that runs your workflows was tidied up inside, and behaves as before — 2026-12-30**
The program that runs your workflows had a few very large files, so fixing one thing risked breaking another. They are now split into small parts, each with one job. The same workflows were run before and after in a test copy of the app, and the results, messages and saved files matched. Nothing you do in Conxa works differently, and it starts as fast as before.
— 2026-12-30
