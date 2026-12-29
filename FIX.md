# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Stopping a waiting run now ends it — 2026-12-29**
When a run paused for you to do something on the page, pressing Stop did not end it, and no other run could start. The same happened if nobody came back to it. Stop now ends the run at once, and a run left waiting too long ends by itself, so your computer is free for the next one.
— 2026-12-29

**Saving to your company copy no longer fails halfway — 2026-12-29**
Having a workflow open while your work was being saved could make the save fail with an "access is denied" error. It now waits a moment and carries on, and it no longer repeats a lot of unneeded work along the way.
— 2026-12-29

**A screen no longer shows a strange error while something is being saved — 2026-12-29**
Opening or refreshing a screen at the exact moment Conxa was saving could show an error about "expecting value". Conxa now finishes saving before it reads, so you see your work instead.
— 2026-12-29

**Starting the app after an update no longer trips over a file in use — 2026-12-29**
With a schedule saved, the first start after an update could fail because one of Conxa's own files was still in use in the background. That file is now left alone when it has not changed.
— 2026-12-29
