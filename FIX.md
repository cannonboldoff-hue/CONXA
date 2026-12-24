# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Conxa now asks when a choice in a drop-down list was renamed — 2026-12-24**
A sales stage called "Prospecting" was renamed "Prospecting (new)" on a website. Conxa stopped with "Something unexpected went wrong", even though someone was watching. Now it shows the closest choices and "None of these", and remembers the answer for the next run. When nobody is watching it still stops, unless you already answered or the new name is almost the same, and the message says which choices the list shows. When a choice is gone from the list, Conxa never swaps in another one it knew from the recording on its own, or the same words in another order, such as "INR to USD" for "USD to INR", or a name with a different symbol, such as "Rh -" for "Rh +". The symbol rule also holds for values you type or give in a list. This has not been tried again on the live site yet.
— 2026-12-24

**Testing a workflow gets ready faster when you have many workflows — 2026-12-24**
Before each test, Conxa copied every workflow your company has, even though only one had changed. With 220 workflows on a busy computer this took about four minutes, while the screen only said the test was running. Now Conxa copies only what changed, which took about a second when measured. A test can still start slowly when the computer is very busy with other work. This has not been tried in a full live test yet.
— 2026-12-24

**Pressing Run now starts the run you just asked for — 2026-12-24**
If you had already opened a workflow's chat and pressed Run again in My workflows, Conxa could start your earlier request instead of the new one. It could reuse the old values, and any question from that run did not show in the chat. Now Conxa starts only the request you just made, and waits for you if something still has to be filled in. This has not been tried in a full live run yet.
— 2026-12-24

**Conxa now checks very long names before every click — 2026-12-24**
Until now Conxa compared a very long name only before a step that cannot be undone. For other clicks it could press whatever had taken that place. Now it compares the long name every time: if it changed, Conxa asks the person watching, or stops when nobody is. A click on something whose words change each time, like the top mail in an inbox, will now ask or stop when those words are different. The same check now also covers a list item you said should always be the same one.
— 2026-12-24

**Long button names are now checked before a step that cannot be undone — 2026-12-24**
Conxa did not compare a button's words when they were very long. If another button had taken its place, that one was pressed. For steps that cannot be undone, Conxa now compares the words and stops if they differ. Also, when you tell Conxa which item a long-named one has become, it now remembers your answer for the next run.
— 2026-12-24

**Conxa no longer presses a different link when the right one was renamed — 2026-12-24**
A label was renamed on a test page, and Conxa pressed another link and said it had finished. Its first look had rightly refused that link, but a later retry pressed it without comparing it with the recording. Now every retry makes the same comparison as the first look. If the name changed, Conxa asks the person watching, or stops when nobody is. A second check found the same mistake was still possible for links and buttons with very long names, and that is closed too. This has not been tried again on the live site yet.
— 2026-12-24

**Testing found a form tab that could not be confirmed — 2026-12-24**
Opening the answers tab of a test form failed its trial run, with a message saying data had been sent and could not be confirmed. Nothing should have been sent. This is written down as an open problem and is not fixed yet. The sign-out and renamed sales stage tests still have no result.
— 2026-12-24

**Testing found a run that pressed the wrong link and said it worked — 2026-12-24**
A label on a test page was renamed, and Conxa pressed a different link, opened the wrong page and reported that it had finished. It should have asked, or stopped if nobody was watching. This is written down as an open problem and is not fixed yet. Two other tests, on a renamed sales stage and on an expired sign-in, could not be completed.
— 2026-12-24

**Reading a price no longer depends on the price of the recording day — 2026-12-24**
A workflow that reads the cheapest fare remembered the fare it showed on the day it was recorded. On another day it searched about eight seconds for the old fare before it took the right one, and it could have read another flight that happened to cost the old amount. Now the amount being read is not used to find it, even when the page writes it in another way. If two prices look the same to Conxa, it stops instead of guessing. Workflows made before this need to be built again, and it has not been tried on the live flight site yet.
— 2026-12-24

**A run no longer flies from the wrong city and calls it done — 2026-12-24**
A flight search was asked to start in Mumbai but searched from a city the site chose by itself, and still said "Done". Conxa had looked at the city list too early, while it still showed the old suggestions, picked nothing, and then took a check that said "no" as good enough. Now Conxa waits for the right choice to show, picks it, and looks whether the page took it. If the choice never shows or the page ignores it, the run stops and says so. This has not been tried again on the live flight site yet.
— 2026-12-24

**Three gaps in today's fixes were closed after a second look — 2026-12-24**
A page that fades its form while it saves could have been taken as finished too early; Conxa now keeps waiting while the page says it is busy. If the app closed while an answer was being saved, that question could stay stuck; it can now be answered again, and only once. If a workflow is recorded again while an older build is still running, the older build is no longer used.
— 2026-12-24

**Conxa no longer waits for a loading bar nobody can see — 2026-12-24**
A flight search showed its results, but Conxa waited five more minutes and called the step unfinished. The site had only made its loading bar invisible, and Conxa still counted it. Now an invisible loading bar no longer holds a run up, while one you can see, or one still fading in, still does. The flight search has not been tried again on the live site yet.
— 2026-12-24

**An old question can no longer change a freshly built workflow — 2026-12-24**
Answering a question while its workflow was being built again could put the old answer on the new version, and add the same final check two or three times. Now Conxa takes no answer until the build is done, and looks again just before saving one. A check that is already there is never added twice.
— 2026-12-24

**Building a workflow again now really starts fresh — 2026-12-24**
After "Build again", the chat could bring up a failed test of the version before as if it still mattered. A workflow could also stay marked as approved, although its new steps had never been tested. Now a new build is always untested and not approved, and the chat knows where the new version begins.
— 2026-12-24

**A workflow no longer keeps a one-time sign-in link as its starting page — 2026-12-24**
One workflow had saved a sign-in link with a missing private part as its starting page, although it opens the normal page when it runs. Building the workflow again now replaces such a link with the page the workflow really opens. The private part itself was never saved.
— 2026-12-24

**Conxa no longer mixes up which step its "can this be undone" answers belong to — 2026-12-24**
While building a workflow, the AI is asked which steps can be undone. It sometimes numbered the steps wrongly, so its answers landed on the wrong ones, and a harmless "Done" button on a calendar blocked approval. Now each answer must clearly belong to its own step, and Conxa asks once more when one is missing. An answer that cannot be matched counts as "cannot be undone", so a real send or delete is never treated as harmless by mistake. Workflows blocked by this need to be built again.
— 2026-12-24

**The flight search retest found one more block — 2026-12-24**
The two earlier wrong stops did not come back and the test passed. Approving was then blocked, because Conxa wrongly thought closing the calendar could not be undone and asked for proof. This is logged to be fixed; nothing changed in the product yet.
— 2026-12-24

**Two wrong stops in the flight search are fixed — 2026-12-24**
The flight search stopped after "Search" because Conxa had learned a harmless "Page loaded." notice as an error message. It now ignores such notices when the recorded step simply opened the next page. It also gave up on the calendar's "Done" button when a slow page had not yet shown the chosen date on it; now it waits up to 20 seconds and still presses only when the right date is there. The flight search must be built again before it is tested.
— 2026-12-24

**Finding an old email and a renamed form answer both passed their tests — 2026-12-24**
Conxa found one message among a hundred and saved its attached file correctly three times. When a form answer was renamed, it asked a watching person and stopped safely when nobody was watching. One customer-records test still waits because the site signed us out.
— 2026-12-24

**The steps for building the automatic bug fixer are written — 2026-12-24**
The owner agreed to the design, using a mailbox made only for testing. The building steps are now written down for review. Nothing is built yet.
— 2026-12-24

**A renamed choice now asks you, and a typed flight address opens the flight page — 2026-12-24**
When a form's answer was renamed, a run you were watching stopped without asking which answer to pick. Now it shows you the answers it sees and lets you choose one or stop. A flight search typed on the Google page used to start on a one-time sign-in address and asked for a secret nobody had; it now opens the address you typed. The check that refuses private links, such as an invitation, now looks at the page the workflow really starts on.
— 2026-12-24

**Two more safety checks after the review — 2026-12-24**

When a recording's first action happens inside a box embedded in a page, Conxa now also checks the address of the page around it, so a private invitation or reset link there still stops the build. When a run finds several equally likely choices in a row that depends on what the person typed, it no longer names the choice from the recording in its question, because that would be the wrong item for this run; it stops instead.

— 2026-12-24
