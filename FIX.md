# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**An admin who had already tried to sign in is now let in too — 2026-12-12**
If a new admin had signed in once before today's earlier fix was finished, they were marked as joined without really being joined to the company, so they kept seeing the "set up your company" page. Every such sign-in now joins them properly.
— 2026-12-12

**A newly added admin is no longer sent back to the company form — 2026-12-12**
Even after the last fix, a person who had just been made an admin still ended up on the "set up your company" page, because the website sent them there before asking the company's records. Now their first sign-in also joins them to the company, and that page opens the company for them instead of showing the form.
— 2026-12-12

**A newly added admin now sees the same company as the first admin — 2026-12-12**
Someone who was made an admin and then signed in was sent to the "set up your company" form, as if they had no company at all. Now, as soon as they sign in with the email that was made an admin, they land on the same company, the same details and the same pages as the first admin, with no form to fill in.
— 2026-12-12

**A company can now have more than one admin — 2026-12-12**
Until now only the person who set up the company could approve and release workflows, and nobody else could be given that power. Now, when you add a person on the Approvals page, a switch makes them an admin straight away, and anyone already on the list can be made an admin from their menu. Any admin can take admin rights away from another admin, but never their own and never the last one, so the company is never left without an admin.
— 2026-12-12

**Two reported problems checked and closed as working as designed — 2026-12-12**
Starting a list from chat did wait for you to look at a column Conxa only guessed, and only started by itself once you had confirmed that pick. The recording window and a workflow run each keep their own saved sign-ins on purpose, so one can show a sign-in page while the other says "Signed in". No change was needed for either.
— 2026-12-12

**Eight smaller problems from the last test round are fixed — 2026-12-12**
A book's "first published" line stayed tied to the book you recorded with, so searching for another book failed; it now reads whatever you searched for. A forecast was named after the city heading above it, and now it is just called text. The summary after a build no longer vanishes because the AI wrote a name with underscores. The dashboard's per-person AI use now matches the allowance bar, because builds are no longer added to people only. The side menu no longer jumps when the browser opens during a run. The same "this needs your answer" message no longer shows twice. If your chat message goes on after a value, such as a name followed by a comma and more words, Conxa now shows the card and waits for you instead of running with half the value. The queue of runs in one message now has automatic tests.
— 2026-12-12

**Asking for several workflows in one message now works — 2026-12-12**
If you wrote "run the forecast, then look up Bach, then look up Conway", Conxa ran only the first one and never said anything about the rest. Now it shows all of them as one list, runs them one after another, and stops to ask you if one does not finish. A workflow that cannot be undone still waits for your own press.
— 2026-12-12

**A workflow that reads a page after you pick something no longer reads the wrong thing — 2026-12-12**
When you typed a different guide or a different book, the workflow still read the one from the recording, and the test said it passed. The step that reads the result is now found by where it sits on the page, not by the words from the recording, so it reads what you picked.
— 2026-12-12

**Dates you give are asked for again — 2026-12-12**
A workflow that picks a date and then reads the date back could end up with no date to fill in, and then failed on a date nobody gave. The read-back now has its own name, so the date is asked for as it should be.
— 2026-12-12

**Clicking a table column title is recorded — 2026-12-12**
When you clicked a column title to sort a table while recording, Conxa did not notice, so the sorting was missing from the workflow. It now records that click.
— 2026-12-12

**Results of runs that start by themselves can be found — 2026-12-12**
A run that Conxa started on a schedule did not show up in Recent runs or in the chat answer about today's runs. Those runs are now listed with what they read. A run that was cut short because Conxa was closed now shows once as "cut short" instead of nothing.
— 2026-12-12

**Smaller fixes in lists, chat and the dashboard — 2026-12-12**
"Start this list over" works on later visits and no longer flashes "0 of 4 finished". A result that only repeats its own name reads once. A run started while another is going says it is waiting its turn. The chat says when there are older runs. The release box says when there is nothing to compare, and the "needs you" list counts failures over the week it shows.
— 2026-12-12

**One complete checklist for the next test round — 2026-12-12**
The last test round finished about two thirds of the checks. The next round now has one self-contained checklist: it lists what is still left, such as the GitHub checks that could not run because the sign-in was lost, and says which results are already known so nobody repeats them.
— 2026-12-12

**No more "Setting up Conxa" screen after an update — 2026-12-12**
After a new version came out, opening Conxa could show a full-screen "Setting up Conxa" download page that you had to wait through. Conxa now opens straight away and fetches the small update quietly in the background. You get the new version when you press the "Restart and update" button at the top.
— 2026-12-12

**The next round of testing is ready to start — 2026-12-12**
The testing checklist now covers everything the last round found, such as the stuck task after a sign-in, the wrongly rejected short headings and the date that was thrown away. It also lists the sign-ins and the second person the owner needs to set up first, so fewer checks are blocked this time.
— 2026-12-12

**Buttons no longer jump while a list runs — 2026-12-12**
When you ran a list of names, the page next to the browser window kept getting wider and narrower after every row, and the Stop button moved around. Now the browser window stays open for the whole list, so the page changes size once at the start and once at the end. That makes it safe to press Stop in the middle of a list.
— 2026-12-12

**Recording window opens in seconds, not minutes — 2026-12-12**
When you pressed record, the browser first visited every site you had signed in to, one after another, before showing your start page. With several sites saved that took a minute or more and flashed pages like your Google account. Now your saved sign-ins are applied without visiting those sites, and the start page showed up in about 2 seconds in our check.
— 2026-12-12

**You are told when a workflow does not read its result — 2026-12-12**
A workflow that creates something, like a ticket, could say "finished" without ever showing the ticket number. Now, when you start testing such a workflow, Conxa tells you plainly that the result is not read and how to add it. It is only a note: it never stops you from testing or approving.
— 2026-12-12
