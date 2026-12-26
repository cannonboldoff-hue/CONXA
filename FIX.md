# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Conxa still asks before a step that can't be undone, after you sign in — 2026-12-26**
If a run you were watching paused for a sign-in, or waited more than two minutes for you, it then stopped asking before sending or deleting something. It now keeps asking until the run ends.
— 2026-12-26

**Popups the website did not label are handled properly — 2026-12-26**
Some popups took over two minutes before Conxa said it was waiting for you, and the message wrongly said "sign in". Now it says within seconds that it is your turn, asks how often to do the same, and repeats what you did only when every word and box of the popup is the same. An answer you gave to any other popup is held to the same rule. It also names a popup that opens while it is typing, and one that is not the popup you recorded.
— 2026-12-26

**Picking "the one that matches" works — 2026-12-26**
When you told Conxa to pick the suggestion that matches what was typed, every run stopped with an odd error. It now waits for the list and picks the one that matches. If several match, it still stops rather than guess.
— 2026-12-26

**Clearer messages during a test — 2026-12-26**
A question about a button was called a popup, and the screen said "Nothing has changed yet" after files had already been made. Both are corrected. When a short message such as "Old drafts deleted" is all that appears, Conxa no longer says that nothing changed; it says it could not confirm the step, because "Not saved" is a short message too. The list of steps that can't be undone names the page of each one.
— 2026-12-26

**"Build again" now picks up fixes for "Always the first row" — 2026-12-26**
A workflow that opens the first row of a list kept using old details even after Build again, so it could refuse a harmless download. Build again now reads the recorded page afresh. Checked with tests only, not yet on the live website.
— 2026-12-26

**Conxa closes only the popup you showed it — 2026-12-26**
A step that closes a popup could press the same button on a different popup, such as a warning that a return was not filed. Now it first checks that it is the popup you closed while recording. Any other popup is left open and named. Workflows made before today need "Build again" before they close popups by themselves.
— 2026-12-26

**What you do by hand is remembered more carefully — 2026-12-26**
Codes and card details typed by hand are never kept. What a page shows, such as client names, is not sent to your admin. If you did the step yourself, Conxa does not press it a second time, and it tells you when it could not remember what you did.
— 2026-12-26

**Typing "once" now means just once — 2026-12-26**
Answering "once" in words was read as "every time". It now means just once. When several steps are asked about together, naming one step no longer changes the answer for the others; say "only Send" to pick just that one.
— 2026-12-26

**Conxa never closes a popup by itself — 2026-12-26**
A popup asking for a password was once closed by the run itself, and the run still said Done. Conxa no longer closes any popup on its own, cookie banners included; it only hides adverts from known advert companies. If you are watching, you decide. If nobody is watching, the run stops and tells you which popup is open.

— 2026-12-26

**You choose: just once, sometimes, or every time — 2026-12-26**
When you record a popup, Conxa asks how often it should be handled. "Sometimes" means only when it shows up, and "Every time" means wait a few seconds for it and then carry on. If a normal step is missing, Conxa carries on only when it can see the next step is ready, so a task does not quietly go wrong. Checked with tests only, not yet in the app.

— 2026-12-26

**One question instead of the same one three times — 2026-12-26**
Conxa used to ask "can this be undone?" again for every step it was unsure about. Now it is one list. The steps it doubts are already ticked, and each line names the page and the button.

— 2026-12-26

**What you do by hand in a run is remembered — 2026-12-26**
If something new appears while you watch a run, you deal with it on the page and press Done. Conxa records what you did the same way it records a new task, asks how often it should happen, and does it for you next time. Passwords and codes are never kept, and others get it only after your admin says yes. Checked with tests only, not yet in the app.

— 2026-12-26

**When a site asks you to sign in again, you get its real sign-in page — 2026-12-26**
If a "please sign in again" popup appears during a run you are watching, Conxa opens the site's own sign-in page. You sign in there, and Conxa sees it and carries on where it stopped. If it cannot carry on there, it starts again, but only if nothing that cannot be undone was already done; otherwise it stops and tells you. A send or pay button is never pressed twice because of this. Checked with tests only, not yet in the app.

— 2026-12-26

**Your answer to a question is no longer lost — 2026-12-26**
Sometimes you answered a question, the answer was used, and Conxa still said one question needed you, with nothing left to answer. This happened when the file with your answers was busy for a moment while being saved. Conxa now tries again, and tells you if it could not save. A workflow that is already stuck needs "Build again" once.

— 2026-12-26

**The first row works when its title has a word like Transfer — 2026-12-26**
With "Always the first row", a run stopped when the newest item was called something like "Change of Transfer Agent", because Conxa took "Transfer" for what the button does. It now tells the title of the item from the words of the button. A button that itself says delete, send or pay still stops the run. If a run does stop here, the message now gives one reason. Build the workflow again to use this.

— 2026-12-26

**A button that only opens a form is less likely to need a yes — 2026-12-26**
An Add button that only opened a form was marked as something that cannot be undone, because the page loaded its lists right after the press. Conxa now also tells the AI, while building, that a form opened after the press. If the AI is not sure, you are still asked. Not yet tried with the real AI or on the real site.

— 2026-12-26

**The practice demos pass their own test — 2026-12-26**
A practice demo could fail its test even though the screen showed the reply was sent, because Conxa mistook the website's own background chatter for the send. Practice now ignores that chatter, names drop-down boxes by their label only, and no longer warns that made-up data was really changed. A new user can finish the practice without a false failure.
— 2026-12-26

**The practice guide no longer traps new users — 2026-12-26**
During the practice, a question could hide its own title, keep asking for words you were not allowed to type, or leave you on the wrong page after signing in.
Questions now stay readable with the arrow always in view, practice never demands those words, and sign-in brings you back to the practice company once the website is updated.
Drop-down fields are also named by their title alone, not by every choice inside them.
— 2026-12-26

**Only what you checked is what runs — 2026-12-26**
Your admin can release a newer version of a workflow while you are working through a list. Until now the rest of the list could run in the new version, though you had checked and said yes to the old one. Conxa now stops before the next row, says the workflow changed, and asks you to check the list again; the rows already done are not repeated. The same goes for a run Conxa starts by itself, and for a run that is waiting for your answer. Scheduled runs still use the newest released version. Checked with tests only, not yet in the app.

— 2026-12-26

**My workflows shows your list at once — 2026-12-26**
The page could stay empty for minutes while Conxa checked for new workflows. Your list now appears straight away and the check goes on behind it. A task you start during the check waits for it, and you can stop it while it waits. If the check brings a newer version that can do something that cannot be undone, Conxa never starts it by itself: it waits for your press. Checked with tests only, not yet in the app.

— 2026-12-26

**Throwing a recording away no longer waits for its video — 2026-12-26**
Pressing Discard first finished the whole video, which took about 50 seconds after ten quiet minutes and longer after more. Conxa now drops the video at once. Finish works as before.

— 2026-12-26

**Scheduled lists see websites the way your recording did — 2026-12-26**
A scheduled list told websites no language, so some could refuse it, and dates could show the day first when your recording had the month first. It now uses the language of your recording. Not yet tried on a real scheduled list.

— 2026-12-26

**Values from an earlier test stay on your computer — 2026-12-26**
After a failed test, the values you had used in the test before it were sent along with the workflow to your company's Conxa account. A file's full location could be among them. They now stay on your computer.

— 2026-12-26

**A task that opens a PDF no longer stops there — 2026-12-26**
When a click opened a PDF in a new tab, the test stopped and said the browser was not at its normal size, though nothing was wrong. PDF tabs are now left out of that check, so the file can be saved. Checked with tests only, not yet on the real site.

— 2026-12-26

**Several buttons with the same name are told apart by their section — 2026-12-26**
A customer page can have an "Add" button in every section, and a run stopped because it could not tell them apart. It now uses the section the button was recorded in. If that is not clear, it asks the person which section, and never guesses.

— 2026-12-26

**You can skip a step that is already done — 2026-12-26**
When a side panel was already closed, the run only offered to open it again. It now also offers to skip that step and go on. This works when someone is watching, and only for that run.

— 2026-12-26

**A download that arrives late is no longer called a failure — 2026-12-26**
A run could stop with "the result didn't appear" when the page was slow to answer a click, or when the list was refreshed just before it. If the file has arrived, that is now the proof. If the click was never made, the run looks for the item again.

— 2026-12-26

**A slow page no longer gets the same click twice — 2026-12-26**
When a button went away for a moment and the page then answered slowly, Conxa could click it twice, or press a "click 3 times" button 5 times and call it done. Now it stops once a click may have sent something, and asks the person to check.

— 2026-12-26

**"Always the first row" now also saves that row's file — 2026-12-26**
After opening the newest email, the task still looked for the old email's attachment by name and stopped. It now takes the attachment of the email it opened. If that email has no attachment, or more than one, the run stops instead of guessing.

— 2026-12-26

**My workflows shows your list at once — 2026-12-26**
The page could stay empty for minutes while Conxa checked for new workflows. Your list now appears straight away and the check goes on behind it. A task you start during the check waits for it, and you can stop it while it waits. If the check brings a newer version that can do something that cannot be undone, Conxa never starts it by itself: it waits for your press. Checked with tests only, not yet in the app.

— 2026-12-26

**Throwing a recording away no longer waits for its video — 2026-12-26**
Pressing Discard first finished the whole video, which took about 50 seconds after ten quiet minutes and longer after more. Conxa now drops the video at once. Finish works as before.

— 2026-12-26

**Scheduled lists see websites the way your recording did — 2026-12-26**
A scheduled list told websites no language, so some could refuse it, and dates could show the day first when your recording had the month first. It now uses the language of your recording. Not yet tried on a real scheduled list.

— 2026-12-26

**Values from an earlier test stay on your computer — 2026-12-26**
After a failed test, the values you had used in the test before it were sent along with the workflow to your company's Conxa account. A file's full location could be among them. They now stay on your computer.

— 2026-12-26

**A task that opens a PDF no longer stops there — 2026-12-26**
When a click opened a PDF in a new tab, the test stopped and said the browser was not at its normal size, though nothing was wrong. PDF tabs are now left out of that check, so the file can be saved. Checked with tests only, not yet on the real site.

— 2026-12-26

**Several buttons with the same name are told apart by their section — 2026-12-26**
A customer page can have an "Add" button in every section, and a run stopped because it could not tell them apart. It now uses the section the button was recorded in. If that is not clear, it asks the person which section, and never guesses.

— 2026-12-26

**You can skip a step that is already done — 2026-12-26**
When a side panel was already closed, the run only offered to open it again. It now also offers to skip that step and go on. This works when someone is watching, and only for that run.

— 2026-12-26

**A download that arrives late is no longer called a failure — 2026-12-26**
A run could stop with "the result didn't appear" when the page was slow to answer a click, or when the list was refreshed just before it. If the file has arrived, that is now the proof. If the click was never made, the run looks for the item again.

— 2026-12-26

**A slow page no longer gets the same click twice — 2026-12-26**
When a button went away for a moment and the page then answered slowly, Conxa could click it twice, or press a "click 3 times" button 5 times and call it done. Now it stops once a click may have sent something, and asks the person to check.

— 2026-12-26

**"Always the first row" now also saves that row's file — 2026-12-26**
After opening the newest email, the task still looked for the old email's attachment by name and stopped. It now takes the attachment of the email it opened. If that email has no attachment, or more than one, the run stops instead of guessing.

— 2026-12-26

**A task that opens a PDF no longer stops there — 2026-12-26**
When a click opened a PDF in a new tab, the test stopped and said the browser was not at its normal size, though nothing was wrong. PDF tabs are now left out of that check, so the file can be saved. Checked with tests only, not yet on the real site.

— 2026-12-26

**Several buttons with the same name are told apart by their section — 2026-12-26**
A customer page can have an "Add" button in every section, and a run stopped because it could not tell them apart. It now uses the section the button was recorded in. If that is not clear, it asks the person which section, and never guesses.

— 2026-12-26

**You can skip a step that is already done — 2026-12-26**
When a side panel was already closed, the run only offered to open it again. It now also offers to skip that step and go on. This works when someone is watching, and only for that run.

— 2026-12-26

**A download that arrives late is no longer called a failure — 2026-12-26**
A run could stop with "the result didn't appear" when the page was slow to answer a click, or when the list was refreshed just before it. If the file has arrived, that is now the proof. If the click was never made, the run looks for the item again.

— 2026-12-26

**A slow page no longer gets the same click twice — 2026-12-26**
When a button went away for a moment and the page then answered slowly, Conxa could click it twice, or press a "click 3 times" button 5 times and call it done. Now it stops once a click may have sent something, and asks the person to check.

— 2026-12-26

**"Always the first row" now also saves that row's file — 2026-12-26**
After opening the newest email, the task still looked for the old email's attachment by name and stopped. It now takes the attachment of the email it opened. If that email has no attachment, or more than one, the run stops instead of guessing.

— 2026-12-26

**A link that cannot be undone is no longer turned into a page address — 2026-12-25**
When you say that a clicked item changes every time, Conxa can open its page directly instead of clicking the link. It could miss that the link does something that cannot be undone. It now checks this properly and keeps the click.

— 2026-12-25

**You can now say "always the first row" — 2026-12-25**
When you click an email or a notice in a list, next time you often want the latest one, but nobody knows its name in advance. Conxa now offers "Always the first row". It tells you this means whatever is on top that day, so it is only the newest if the list is sorted that way, and it stops if the list is empty or if the top row has a different button in that place, for example "Delete". Later steps that use the old item's name still stop. This has not been tried in the full app yet.

— 2026-12-25

**A date you called different every time can no longer be fixed by mistake — 2026-12-25**
You could say that two dates change every time, and the next question still offered to always use the recorded date. Choosing it by mistake froze both dates. That choice is no longer offered once you have said the date changes.

— 2026-12-25

**Conxa asks only for the boxes a task really uses — 2026-12-25**
After you removed steps, Conxa could still demand a value that nothing used. It could also add a box in the chat that did nothing and then say it already existed. Both are fixed.

— 2026-12-25

**"Always send this file" now works, or is not offered — 2026-12-25**
Conxa remembered only the name of the file you chose, not where it was, so every later run failed. It now remembers the place, on your computer only; the place is never sent to the cloud or to colleagues. On another computer, or if the file has moved, the run asks for the file.

— 2026-12-25

**A suggestion is found by its full name — 2026-12-25**
When two suggestions both held the words you typed, the run stopped, even though it knew which one you had picked. It now looks for the full name of that one. If two have the same full name, it still stops.

— 2026-12-25

**Questions put what you did first — 2026-12-25**
The question about a popup listed another button before the one you pressed. Yours now comes first. Words that were only on show in a list are also no longer taken as proof that a step worked.

— 2026-12-25

**A popup that does not show up no longer stops the run — 2026-12-25**
If you said a popup appears only sometimes, the run still waited for a sign that closing it had worked, even when there was nothing to close. Now it moves on. If you asked to approve closing that popup, you are still asked every time. Conxa also checks a second time before it says that a button cannot be undone, unless one of its first answers was a yes.

— 2026-12-25

**The first summary is honest about what you typed — 2026-12-25**
It said that some typed values would stay as recorded, and then asked about them later. It now says that it will ask. Words typed in a search you closed without picking anything are no longer suggested as something to fill in. Under the summary you now also see what you really picked from lists, so a wrong sentence is easy to spot.

— 2026-12-25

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
