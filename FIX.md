# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Boxes without a proper name still stop a run — 2026-12-27**
On a staff form, Conxa cannot tell the license number box from the street box, because the website does not link a box to its caption. We tried using the words next to each box, but a page with two "Street 1" boxes could then get the address in the wrong one. We took that out again. Conxa stops and types nothing there, as before, and the fault is back on the list.
— 2026-12-27

**A date can no longer be offered to a name box — 2026-12-27**
When a website had changed the way it asks for dates, Conxa asked "Is this the right one?" and listed the name boxes. Those are never offered for a date now. If the website asks for the day and month in another order than when you recorded, Conxa stops before typing. When it is sure which box is the date box, it also tells you why and asks you to record again. Checked with tests, not yet on the live website.
— 2026-12-27

**Picking a contact from a list no longer stops for nothing — 2026-12-27**
In Salesforce, the list under the box also has a "Search for..." line with the same words as the contact, so Conxa stopped. It now picks the contact you picked while recording. If that contact is not in the list and you are watching, it asks which one you mean; if nobody is watching, it stops. Checked with tests, not yet on the live website.
— 2026-12-27

**Staff onboarding check did not pass — 2026-12-27**
Conxa stopped part-way because some boxes on that website have no proper names. It saved nothing wrong. Three faults are on the list.
— 2026-12-27

**A last name is no longer called a middle name — 2026-12-27**
On a new-joiner form, three name boxes sit under one caption, "Employee Full Name". Conxa's AI saw only that caption and called the last name box the "middle name". The workflow itself was set to the right box, so only the wording was wrong. The AI is now also told the grey text inside each box, such as "Last Name", so the step and the test form should use the right name. This has been checked with tests, not yet on the real site.
— 2026-12-27

**Three faults written down from the staff onboarding check — 2026-12-27**
While learning a new-joiner form, Conxa named one box wrongly and asked two confusing questions. The test could not finish because the sign-in had run out. The faults are on the list to check and fix.
— 2026-12-27

**Conxa waits longer for a list of suggestions before it picks — 2026-12-27**
When Conxa types a name and picks the one suggestion that matches, a second match could load a moment later, after Conxa had already picked the first. It now waits until the list has been still for a second and does not say it is loading, then looks again. If several match, it stops and picks nothing. A list that pauses for longer than a second without showing that it is loading can still be picked from too early; that is on the list to fix.
— 2026-12-27

**A message alone no longer counts as "it worked" — 2026-12-27**
If a website answered a button with a long message such as "Your changes could not be saved because the period is closed", Conxa could take it as a sign of success and say "Done". New words alone now prove nothing. Conxa says it could not confirm the step, and it stops there if the step can't be undone or if nobody is watching. If a workflow's only sign of success is a message, tell Conxa which words to look for. An error that brings its own button, such as a small "x" to close it, can still be taken for success; that is on the list to fix.

It also no longer presses a button a second time when only a late message, or a frozen page, followed the first press.
— 2026-12-27

**Three new faults written down after a retest — 2026-12-27**
The last round of checks on real websites found no wrong result. It did find an answer that can be lost while you are building, and two confusing questions. They are on the list to fix.
— 2026-12-27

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

**Questions during a run now sit at the bottom — 2026-12-26**
When a test or a run stopped to ask something, the question was in the middle of the chat with a long list of steps under it.
It now waits just above the message box, and the steps stay in the chat.
— 2026-12-26

**Every question is now short and plain — 2026-12-26**
Questions repeated themselves and some answers were confusing, such as "No, it changes every time" about a date.
Each question now asks one thing with short choices, and the AI no longer rewrites it into something longer. Questions already on screen change after you press Build again.
— 2026-12-26

**Questions are no longer said twice — 2026-12-26**
Many questions came with a grey paragraph above them that asked the same thing in other words.
That paragraph is now gone. It stays only where it tells you something you need to answer, such as the words you typed.
— 2026-12-26

**Questions now have back and forward arrows — 2026-12-26**
When there were several questions, some showed only a back arrow, and a "Hide for now" link could tuck the question away.
Now both arrows show: pick an answer, then press the forward arrow. The hide link is gone.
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

**A practice page that fails to load now reloads itself — 2026-12-26**
A shaky connection could drop part of the practice page, leaving it on “Loading…” for good with no way forward. The page now notices and loads again by itself. This takes effect once the website is updated.
— 2026-12-26

**The Testing page in Settings is gone — 2026-12-26**
Settings had a page with one switch for explaining why a test failed. Nobody needs to turn that off, so the page is removed.
Conxa now always explains a failed test and suggests a fix. Nothing changes until you press Apply.
— 2026-12-26

**The practice chat now feels like the real thing — 2026-12-26**
The chat part of the guide was a button and a list of ticks. Now the request types itself, the details appear already filled in, and a practice browser opens and does the job before saying Done. Nothing really runs, and the screen says so.
— 2026-12-26

**The practice test now uses new details — 2026-12-26**
The practice test filled in the same details you had just typed, so it looked like Conxa was only repeating you. It now fills in a new customer, new support choices and new leave dates, so you can see it handle a different case. Checked with tests only, not yet in the app.
— 2026-12-26

**The practice no longer stops at a name already used — 2026-12-26**
At the first practice step Conxa could fill in a name that was already taken, and the box was locked, so there was no way forward. Practice now picks the next free number by itself, and pressing a demo twice can no longer restart it halfway.
— 2026-12-26

**The first-time guide now shows how to use Chat — 2026-12-26**
People who only run workflows had no walk-through, and builders were never shown that an approved workflow can simply be asked for.
Both now practise it: type in plain words, press Run now, and watch the steps tick off.
The screen says it is practice and that nothing really runs.
— 2026-12-26

**The practice demos pass their own test — 2026-12-26**
A practice demo could fail its test even though the screen showed the reply was sent, because Conxa mistook the website's own background chatter for the send. Practice now ignores that chatter, names drop-down boxes by their label only, and no longer warns that made-up data was really changed. A new user can finish the practice without a false failure.
— 2026-12-26

**The practice guide no longer traps new users — 2026-12-26**
During the practice, a question could hide its own title, keep asking for words you were not allowed to type, or leave you on the wrong page after signing in.
Questions now stay readable with the arrow always in view, practice never demands those words, and sign-in brings you back to the practice company once the website is updated.
Drop-down fields are also named by their title alone, not by every choice inside them.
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

**The new-user guide matches the app again — 2026-12-26**
Most new people never saw the welcome, and it described an older Conxa. It now shows once on a new computer, with three picture cards for people who only run tasks. The practice uses the same New workflow chat as real work and asks you to sign in before it starts recording. Its saved practice answers still need to be recorded again.

— 2026-12-26

**The demo sheet now looks like a real one — 2026-12-26**
The 69 made-up loan leads no longer say "Demo", "Sample" or "example". They have ordinary names, businesses, phone numbers and emails, all invented. The film's last screen says so in small print, so nobody thinks real customer details were shown.

— 2026-12-26

**The demo video will be made at the best quality this laptop allows — 2026-12-26**
The guide now records the screen in full colour with almost nothing lost, builds a sharper film than normal HD, and asks for several takes and at least three rounds of review. We tested recording on this laptop: it drops frames when other programs are open, so everything else must be closed first. Nothing has been filmed yet.

— 2026-12-26

**The demo video now shows 69 leads instead of 12 — 2026-12-26**
A longer list makes the saved work much easier to see. The sheet of 69 made-up people is ready; one has a missing business name on purpose, so the film should end with 68 entered and 1 held back. Nothing has been filmed yet.

— 2026-12-26

**The demo video will be calmer and show the product more — 2026-12-26**
The guide now asks for the feel of Claude's own demo videos: the app in a clean floating window, slow zooms, very few words and a friendly voice with quiet gaps. It keeps Conxa's own name and colours, so nobody mistakes it for a film by the makers of Claude. Nothing has been filmed yet.

— 2026-12-26

**The demo video guide now has a voice script — 2026-12-26**
The guide for making the demo video now says exactly what the voice says in each shot. It also says which connected editing tools to use for voice, music, cards and captions, and how many credits may be spent. No voice or video has been made yet.

— 2026-12-26
