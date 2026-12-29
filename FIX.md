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

**The homepage shows the new demo video — 2026-12-29**
The website still played a short older film, with a written copy of it underneath. It now shows the new demo video from YouTube, which plays when you press it. The written copy and the old chapter buttons are gone, because they described the older film.
— 2026-12-29

**A saved lead is no longer reported as "did not finish" — 2026-12-29**
Salesforce saved the lead, but Conxa sometimes stopped looking before "Lead was created" appeared, and marked the row as failed. Someone could then have entered the same lead twice. Conxa now keeps looking for up to 10 more seconds before it gives up, and it never presses Save a second time. This was checked on a stand-in page, not yet on a real Salesforce list.
— 2026-12-29

**My applications shows a new person what to sign in to — 2026-12-29**
A new staff person was told that none of their workflows needs a sign-in, even after pressing Sync now. The page now updates whenever workflows are downloaded, and it still remembers the sign-ins it already knew about.
— 2026-12-29

**The first sign-in no longer looks broken — 2026-12-29**
A new person saw empty grey rows for about a minute, and pressing Sync now said Conxa was busy with a run when nothing was running. The page now says it is getting your workflows, and Sync now waits for the download already under way. The first download itself is not faster.
— 2026-12-29

**The tidied-up app and the latest fixes are now one version — 2026-12-29**
The tidy-up of the app and the newest fixes had been made separately, so each was missing the other. They are now joined, and nothing from either side was lost. All the automatic checks pass on the joined version.
— 2026-12-29
