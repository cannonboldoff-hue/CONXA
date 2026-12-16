# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**A button or row that is not on the page is no longer replaced by another one from the same spot — 2026-12-16**
When the item a workflow was taught to click (a file in a long list, for example) was not on the page, Conxa could still click whatever sat in the same place, and the run then failed with a confusing message. Now, if the item on the page has different words from the one you taught, Conxa does not click it: a run you are watching asks you, and any other run stops and says what it saw instead. Restart the app to get this.
— 2026-12-16

**The first run after opening the app no longer fails with "window minimized or hidden" — 2026-12-16**
The first time you ran a workflow after starting Conxa, it stopped at once and said its browser window was minimized or hidden, even though the window was open. The page had not been given a size yet, so it counted as zero wide. Conxa now waits a moment for the browser area to be sized, and if it still has no size it sizes the page itself and keeps it out of sight until the screen reports where it belongs. The warning appears now only when the window really is minimized. The cause was that a page hidden before it was ever shown was never given its size, so Conxa now shows it for an instant, out of sight, before hiding it. Restart the app to get this.
— 2026-12-16

**A box the page fills in by itself is no longer recorded as your typing — 2026-12-16**
After you typed a web address and pressed Enter, the page's own pre-filled search box was recorded as if you had typed in it, and the workflow typed the same filter twice on every run. Conxa now records typing only in a box you clicked, pressed a key in or pasted into. Record the workflow again to get the shorter version. Run steps with internal names such as "interact_..." now show plain words like "Clicking an item".
— 2026-12-16

**Pressing "Run now" in a chat can no longer start the same job twice — 2026-12-16**
When a workflow finished from a chat, its card showed a live "Run now" button for a moment before it went away, and pressing it ran the job a second time. A job that creates things would have created two. The summary now goes into the chat first, so the button never comes back, and one chat request can only be started once even if "Auto approve" and a press arrive together.
— 2026-12-16

**Approve no longer asks "How can we tell it worked?" a second time — 2026-12-16**
For a step that cannot be undone, ticking the suggested checks did not count as proof, so Approve asked again after a test run had already happened. The question now says up front that you must type a few words you see on the screen once it worked, and refuses a tick-only answer on the spot. Nothing was loosened: a step that cannot be undone still needs proof you agreed to before it can be approved.
— 2026-12-16

**A list can now include "Read", "Borrow" and similar buttons — 2026-12-16**
When Conxa captured a list of books, the Read, Borrow and Preview buttons were left out, so you could not ask which books can be borrowed. Now, if you press one of those buttons while picking the list, Conxa remembers that kind of button and includes that column every run. Lists where you press nothing are read as before, so GitHub rows still do not pick up "Sponsor" or "Star". Capture the list again to get the column.
— 2026-12-16

**A list captured under a heading like "370k results" is named "results" — 2026-12-16**
The list name was cut at its number and came out as "K results" in questions and test results. The count is now dropped and the list is named by the words after it. The columns of rows that differ in shape are still not lined up; that is open.
— 2026-12-16

**A list with striped rows is now read in full — 2026-12-16**
On a forecast page every other row is coloured differently, and Conxa read only one colour of row, so a 14-period forecast came back with 7 and still said "finished". Conxa now treats the coloured and plain rows as one list. Record the list again, or build the workflow again, to get all the rows.
— 2026-12-16

**Opening a search box no longer asks "can this be undone?" — 2026-12-16**
Clicking a site's Search button only opens the search box, but one recording of it was treated as something that cannot be undone, which added questions and checks the test could never pass. Conxa now treats a click that only opens a menu or search box as harmless every time. Build the workflow again to drop those checks.
— 2026-12-16

**Two different key presses in a row are both kept — 2026-12-16**
Pressing Enter to pick a label and then Escape to close the list was recorded as two presses, but the second was thrown away as a repeat of the first, so the list stayed open and the next click was blocked. Conxa now keeps different keys as separate steps. Build the workflow again to get the Escape back.
— 2026-12-16

**The "which of these change each time" question says what is already ticked — 2026-12-16**
Every box in that question starts ticked, so someone who clicked the one they wanted to change actually switched it off, and the ticket title stayed fixed. The question now says the ticked ones are a guess and can be unticked, and the build message no longer lists the boxes the test will show until that question is answered.
— 2026-12-16

**"Capture a table or list" now reads the real list — 2026-12-16**
When you captured a list of search results, Conxa said it would read 20 rows, but every run came back with just two lumps: all the books run together, and the page's filter panel. Conxa now remembers that you chose a whole list and reads each item on its own, and a run that cannot find the list stops and says so instead of reporting "finished". Record such a workflow again to get this.
— 2026-12-16

**Run forms use the field's own name — 2026-12-16**
When you ran a workflow from chat, its boxes were called "choice" and "notes" instead of the names you saw while teaching it, such as "Team size" and "Note". Conxa now keeps each box's own name with the workflow. Existing workflows show it after they are built or released again.
— 2026-12-16

**Clicking the grey hint text of a drop-down no longer stops the run — 2026-12-16**
On some sites a drop-down shows grey words like "Please select" with an invisible layer of the same drop-down on top, and a run refused to click, saying something was covering the button. A person's click there simply opens the drop-down, so Conxa now does the same when the layer on top belongs to the same drop-down. A real pop-up or banner in the way still stops the run.
— 2026-12-16

**A choice from a drop-down is no longer checked against its whole long description — 2026-12-16**
When you picked an option such as "Team-managed" from a drop-down, the test also demanded that the box show the option's full description, which it never does, so a correct pick failed. Conxa no longer makes that check for options picked from a custom drop-down; the other checks still confirm the choice. Build the workflow again to get this.
— 2026-12-16

**Closing a harmless side panel no longer asks "Yes, go ahead" — 2026-12-16**
A recorded click that only closed a side panel was treated as something that cannot be undone, so every run stopped to ask and the question used an internal name. A popup step is no longer marked as cannot-be-undone by itself, so these runs go straight through. Build the workflow again to get this.
— 2026-12-16

**Step-by-step windows are no longer called popups — 2026-12-16**
After a window with Next and Back buttons was fixed, older workflows still made Conxa ask whether to be ready for a "message box" that was really just that window, and its steps were named as popups. Conxa now ignores those old entries and calls the steps "window" steps.
— 2026-12-16

**A tour or tip card with one "Got it" button is closed by itself — 2026-12-16**
A walkthrough card with "Next" and "Got it" covering the page made a run stop with "something was covering the button". When a card has nothing to fill in and only one plain way out, Conxa now presses it and carries on. Cards with a real choice, a box to fill in, or two named ways out such as "Skip tour" and "Got it" are still left to you.
— 2026-12-16

**Safer handling of covered buttons, tour cards and popups — 2026-12-16**
After review, Conxa now clicks through a covering layer only for plain text that belongs to the same drop-down; a button covered by another button, a busy overlay or a tooltip is never pressed. Windows with a "Back" or "Go back" button next to Delete, Pay or Discard are treated as real questions again, and a tour card is not closed when it mentions terms, payments or deleting, or holds something you typed. A popup the AI is sure cannot be undone still asks first.
— 2026-12-16

**The "app may have been redesigned" note appears less often — 2026-12-16**
Right after opening a big app, Conxa looked for landmarks before the page had finished drawing and wrongly said the app had been redesigned. It now looks again a few times before saying so.
— 2026-12-16

**A long choice in a drop-down list can now be picked — 2026-12-16**
When a drop-down offered a choice with a long description, such as Jira's "Team-managed" option, Conxa saved only the first part of its words, so a run could never find the choice and stopped. Conxa now saves the whole text, and a workflow recorded earlier also finds the choice from its saved first part. Picking an answer to "Which one did you mean?" now works too.
— 2026-12-16

**Changing a step is no longer refused because of how it was originally recorded — 2026-12-16**
When a step was recorded on a page that gives its buttons made-up names, typing your own words under "How can we tell it worked?" or saving a small change in Human Edit was refused with a message about the "main selector". Conxa now only checks the part you are changing, and the message says in plain words that the step points at something it can't find reliably.
— 2026-12-16

**A step-by-step window is no longer treated as a pop-up that needs a decision — 2026-12-16**
A setup wizard with Back and Next, like Jira's new-space window, was shown as a pop-up asking whether to "always click Next", and its steps were folded into one step that could not be undone. Conxa now recognises a window with Back or Next as a series of ordinary steps. A click that only opens a panel is also no longer required to change the page address.
— 2026-12-16

**The "app may have been redesigned" note now appears only when a run had trouble — 2026-12-16**
Every finished run could end with a note saying the website may have been redesigned, even when it ran perfectly. The note now appears only when the run stopped or had to work around a problem.
— 2026-12-16

**Text a web page fills in by itself is no longer recorded as your typing — 2026-12-16**
On GitHub's issue list the page puts a search filter in its own search box. Conxa wrote it down as something you typed, so every run clicked into that box, opened a list of filter suggestions over the issue, and waited several seconds for it to clear. Conxa now writes down a change in a box only when you clicked in it, typed in it or pasted into it yourself.
— 2026-12-16

**A button's stored text no longer includes a spacing glitch that could never match — 2026-12-16**
For GitHub's Create button, the recording saved its label together with a keyboard hint as "Create ( control enter )", which the browser never finds on the page. The runs still worked through other ways of finding the button, but one backup was dead weight. Conxa now saves the label only when it reads the same way the browser reads it, and otherwise leaves it out.
— 2026-12-16

**A workflow you just approved now shows up in My workflows right away — 2026-12-16**
After you approved a workflow, the My workflows page could keep showing its old list for up to five minutes, so the new workflow looked missing until the app was reloaded. Approving now tells the page to check again the next time it is opened.
— 2026-12-16

**A box the page empties by itself is no longer copied as a step — 2026-12-16**
When you pressed Enter to pick a label, the page cleared its own search box, and Conxa wrote that down as if you had emptied it. In a run, that extra step reopened the label list and took the label you had just picked off the ticket again, so tickets were made without it. Conxa now ignores a box the page emptied by itself, and a new recording of such a form no longer has the extra steps. A workflow built from an older recording also drops it when the box went empty right after Enter. A box you really emptied is still kept.
— 2026-12-16

**A run now waits a moment when the page is still busy with the last step — 2026-12-16**
On GitHub's new-repository page, pressing Create while the page was still checking the name did nothing, and the run then waited over two minutes before trying again, or stopped with no repository made. Before a button press that cannot be done twice, Conxa now waits (up to 10 seconds) until the page has answered what the last step started. It also no longer waits out the same missing page change twice, which cuts about a minute off a failed press. Not fixed: if a page sends other data around the press, a run can still stop, on purpose, so nothing is sent twice.
— 2026-12-16


**Picking a label from a list after typing it now waits for the list — 2026-12-16**
When you typed a label (or a name) into a box that offers a list and pressed Enter, a test could press Enter before the list had loaded, so nothing was picked and the ticket was made without its label. Conxa now picks the one offered choice that holds your words, waiting for the list to appear, and a test stops with a clear message if it is not there. The chat card for a key press also says "Press the Escape key after step 13" instead of a technical name.
— 2026-12-16
**A cookie notice built by the website itself is now closed for you — 2026-12-16**
When a cookie notice sat on top of the button a run needed, Conxa only knew how to close notices made by the well-known cookie tools. A website that wrote its own notice, such as the European Central Bank, was left open and the run stopped. Conxa now also finds the buttons of any notice that talks about cookies, and presses only the one that accepts them (never the one that refuses, and never a notice about terms or any other agreement). When a button is covered and cannot be closed, the message now says something on the page was covering it, instead of saying the page did not respond in time.
— 2026-12-16

**A test no longer stops at a text box that has a hint written inside it — 2026-12-16**
In some forms (Jira's new-ticket form, for one) the grey hint inside an empty box, like "Add a description", is drawn on top of the box and cannot be clicked. The test aimed at the hint, found it "covered" by the box under it, and stopped. Conxa now skips anything the page itself made unclickable and clicks the box the way you did. Separately, when Conxa was trying to clear something in the way, it pressed Escape, and in a window holding your unsaved typing that raised a "Your changes won't be saved" warning, which was then wrongly blamed for the failure. It no longer presses Escape there.
— 2026-12-16

**A form you really sent is now recognised as sent — 2026-12-16**
After you sent a Google Form from a test, the form went through but the test still said "Couldn't confirm it worked". The words you typed as proof ("Your response has been recorded") were only looked for in pop-up style messages, and a thank-you page shows them as ordinary text. Conxa now also reads the page's own text for the words you typed, and still counts them only if they were not on the page before the click. A page that never shows them still ends as "couldn't confirm".
— 2026-12-16

**The "How can we tell it worked?" card no longer ticks a claim that cannot be true — 2026-12-16**
For a form, the card ticked "what you entered now shows up on the page" for you, even though the form's thank-you page never repeats what was typed. It now leaves that option unticked when your recording never showed it, and says why. The card also says the box for your own words is inside the card, and typing in the chat now points you to that box instead of only telling you to tick.
— 2026-12-16

**Plain name for what a workflow hands back — 2026-12-16**
After building a workflow that reads a page, the card said it would be shown to the user as "new_york_ny", a computer-style name. It now shows the same name in everyday words, such as "New york ny".
— 2026-12-16

**Safety checks from the review of this week's fixes — 2026-12-16**
A "Submit" or "Send" button that did nothing could have been reported as done when the page address was expected to change but did not. It now always needs proof that something happened. A workflow that searches for an item and then opens that item's row no longer stops because the row shows a different item than the recording. Pressing Enter in a search or filter box is now replayed as Enter unless a list of choices was open when you recorded it. A small window with a link such as "Renew plan" is now left for you to decide instead of being closed for you. A list called "2024 filings" keeps its year in its name.
— 2026-12-16
