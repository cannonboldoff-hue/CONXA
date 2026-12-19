# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.


**The first level of everyday tasks was checked again, all 18 — 2026-12-19**

Each of the 18 test tasks has now passed, but not in one clean go: some had to be tried again, and one real fault was fixed part way through. This was a few tries each, so it is not a promise of how often they work. Test items left on the test accounts are listed for the owner to remove.

— 2026-12-19

**The details beside a task are filled in — 2026-12-19**

The side panel showed dashes for the number of steps, the sign-in needed and the apps used, even for a task that was already built and being tested. It now shows them.

— 2026-12-19

**Jira's space box is set before anything can cover it — 2026-12-19**

When Jira's Create window opened on the wrong space, a test ticket run could not change it, because the step came after the label list had opened on top. The step now comes first. The run had stopped safely without creating anything.

— 2026-12-19

**"Don't run this" no longer runs the task — 2026-12-19**

In a chat opened for one task, a message such as "don't run this" could start it without waiting for you. When the app is not sure what you meant, you now press Run yourself. A hidden box on a web page also no longer makes a good step look failed.

— 2026-12-19

**Chat no longer starts a task on a guess from one word — 2026-12-19**

Asking for "the GST report" could start a different task simply called "Report", without waiting for you. Now, if a task name in your message changes the choice, you press Run yourself, and longer requests keep the right tasks and details. Rarer cases where a press that did nothing could count as done, or two look-alike items be confused, are also fixed.

— 2026-12-19

**The right task from chat, and fewer false stops on GitHub — 2026-12-19**

Naming a task in chat could start another one whose name differed only in the numbers at the end; the name you type now wins. A search test could report a failure although the results were right, and picking a different issue than the one shown could pause for a few seconds. Both are fixed, but not yet tried again on the live sites.

— 2026-12-19

**The last two GitHub safety checks passed — 2026-12-19**

We changed the hidden details of a button, and in another test removed a file from a list. The task still pressed the right button, and stopped safely without clicking when the file was gone. We also saw that tasks do not run while the app window is minimized.

— 2026-12-19

**Two more safety nets checked on GitHub — 2026-12-19**

We checked that a task still works when a page is slow to approve a new name, and when a list keeps redrawing while the task is about to click. Both finished correctly and clicked the right thing. We also noticed a short pause when the task picks a different item than the one it was shown, and noted it to look into.

— 2026-12-19

**A menu that only opens on hover still works when it is slow to open — 2026-12-19**

Some menus show their choices only while the mouse rests on them, and sometimes they do not open the first time. On our own practice page, a task noticed this, tried the menu again and clicked the right choice. Two other checks that need a GitHub sign-in are still waiting.

— 2026-12-19

**Tasks now proven to get past pop-ups in their way — 2026-12-19**

A cookie notice or a welcome pop-up can cover the button a task needs. Three such cases were tried live and Conxa closed the harmless ones itself and finished, but never agreed to new terms for anyone. These checks can now be run again with one command.

— 2026-12-19

**Three more everyday tasks can now be re-checked by themselves — 2026-12-19**

Checking that Conxa can still create a repository, a ticket and an issue used to need someone to do it by hand each time. All three were done live, passed, and were saved so they can be run again with one command. This makes it quicker to catch a task that stops working.

— 2026-12-19

**Results in chat now show as a table — 2026-12-19**

After a test, what a task read from a page showed as a neat table, but after a run from chat it was a long list of lines that stopped at ten rows. Chat now shows the same table, with every row and the button to save it as a spreadsheet. Older chats stay as they were.

— 2026-12-19

**A choice listed twice is now your pick, not a dead end — 2026-12-19**

Some lists show the same choice twice, such as under "Recent" and again under "All", and the task simply stopped. If you are watching, Conxa now asks which one you mean and remembers it while the list reads the same. If nobody is watching, it stops before anything is sent and says which box it could not set.

— 2026-12-19
