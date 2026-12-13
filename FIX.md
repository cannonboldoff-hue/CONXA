# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The latest safety and clarity fixes are being sent out — 2026-12-13**
The recent fixes for runs, lists, the app's screens and the admin website are being released as an update to the app and its engine.
The update arrives by itself once it has been built and checked.
— 2026-12-13

**Safer runs: nothing you copied is ever pasted in — 2026-12-13**
A run could paste whatever you had last copied into a website, and downloading a file asked for approval as if it could not be undone.
Copied text is no longer replayed, harmless clicks no longer ask, and a list asks you one yes before it starts instead of failing on every line.
— 2026-12-13

**Recording, building and running behave more sensibly — 2026-12-13**
Tests could not be approved, chat repeated itself, a scheduled date task stopped although it had worked, and stop messages were hard to understand.
These are fixed, you can schedule something just once, and a failed scheduled run now leaves a notification you can find later.
— 2026-12-13

**The admin dashboard tells the truth — 2026-12-13**
A rejected change showed as released, its author was never told, and workflows that mostly failed looked healthy.
Rejecting now asks for a reason the author sees, and dates, computer counts and names are shown correctly.
— 2026-12-13

**Written instructions for testing the easy tasks — 2026-12-13**
There was no single set of instructions for testing every easy task and fixing what fails.
There is now one: it tests, fixes, tests again, and ends with a full run of everything. Nothing has been tested yet.
— 2026-12-13

**A renamed field was handled well, a row button was not — 2026-12-13**
When a Salesforce field got a new name, the task asked which one to use and then finished.
A button on one line of a list could not be told apart from the others, so the task stopped. Nothing in the product was changed.
— 2026-12-13

**Tasks that should follow a new choice often stick to the first one — 2026-12-13**
A task taught on one account or project often failed or ignored the request when asked for another, and a finished spreadsheet list can be restarted with no warning.
These and other new findings are written down with how to see them. Nothing in the product was changed.
— 2026-12-13

**More testing found that lists cannot run tasks that ask first — 2026-12-13**
A task that stops to ask "go ahead?" fails on every line when run from a spreadsheet, and "newest version" does not pick the newest by itself.
Both are written down with how to see them. Nothing in the product was changed.
— 2026-12-13

**A full day of testing found things to fix before pilots — 2026-12-13**
Simple and medium tasks are not ready yet: some could not be recorded or tested, a task can paste whatever you last copied into a website, and a rejected change shows as released.
Everything is written down with how to see it. Nothing in the product was changed.
— 2026-12-13

**The newest fixes are being sent out — 2026-12-13**
The fixes for the donation banner, lost tasks and slow saving are being released as an update to the app and its engine. The update arrives by itself once it has been built and checked.
— 2026-12-13

**The donation banner can now be closed while recording — 2026-12-13**
While recording, a click inside a banner or box that comes from another website landed in the wrong place, and a later run could leave the banner open while saying it passed.
Both are fixed: the click is recorded, and the run closes the banner when it is there. The run part reaches the app with its next engine update.
— 2026-12-13

**A started task and a typed message are no longer lost — 2026-12-13**
A task started just as another one finished could disappear and leave only the "Run now" button, and a message typed just before closing the app vanished. Both are now kept. On the real screens the lost task and lost message are fixed; saving took 34 and 48 seconds, but about 7 minutes when the internet link to the company copy dropped.
— 2026-12-13

**Today’s fixes are on their way to your computers — 2026-12-13**
The fixes for waiting tasks, lists, searches and screens are being released as an update to the app and its engine. The update arrives by itself once it has been built and checked.
— 2026-12-13

**Waiting tasks, lists and searches behave properly again — 2026-12-13**
Waiting tasks now carry on and show their results, a list no longer stops without a reason, and a date that could be read two ways is read the way you showed it. Typing in the chat no longer lands in the page a task is working on, and searches return every name. The computer's own checks pass, and some of it was tried on the real screens; the waiting-task part still needs trying.
— 2026-12-13

**Clearer screens for staff and the admin — 2026-12-13**
My workflows scrolls again, a task's browser stays in the chat that started it, and schedules show what they did. The admin sees which step will be skipped and a true count of tasks that did not finish. Buttons and messages now say what they really do.
— 2026-12-13

**The tester now asks you to sign in instead of skipping — 2026-12-13**
When a site is not signed in, the test script used to skip those tasks. Now the tester tells you, carries on with other tasks, and finishes the waiting ones after you sign in. Fewer tasks go untested.
— 2026-12-13

**The test script now covers paying — 2026-12-13**
Payments are in practice mode, so the tester may now buy, fail, cancel and repeat purchases. This checks that nobody gets something without paying or pays twice. The tester stops if a payment page looks like it would take real money.
— 2026-12-13

**A fresh test script for simple and medium tasks — 2026-12-13**
There is now one ready-to-use script for testing everyday and mid-level tasks, from scratch. It asks the tester to look for faults and also for places where the screens could be clearer or easier. It leaves out all earlier findings, so the tester judges only what they see today.
— 2026-12-13

**More testing found problems with waiting tasks and lists — 2026-12-13**
When several tasks wait their turn, some never show their result or never run, and a list can stop partway without saying why. A list whose dates could be read either way also started without asking which way round they are. Everything is written down with how to see it; nothing in the product was changed yet.
— 2026-12-13
