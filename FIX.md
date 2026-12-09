# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**You can sign in during a test, then it carries on — 2026-12-10**
While a test ran, the built-in browser was locked, so when a sign-in page appeared (at the start or because a session ran out halfway) you could not click anything and the test just ended. The sign-in page is now unlocked for you, the test waits while you sign in, then locks the page again and continues from where it stopped. If you do not sign in within ten minutes, the test stops with the usual "sign in, then run again" message.
— 2026-12-10

**A run now asks before the one step that cannot be undone — 2026-12-09**
When you ran a workflow like "Create repository" from your list, it clicked the final button straight away, and on some sites the page was not ready, so the run failed even though the test had passed. A run you are watching now stops just before that step, shows what is next, and waits for "Yes, go ahead". Runs nobody is watching behave as before.
— 2026-12-09

**Approving right after a passing test now reaches your admin — 2026-12-09**
After a good test the app sometimes tidied the workflow and the company never heard about the final version, so your approval was refused and kept retrying for nothing. The tidy-up is now reported with the test, and if the company still needs a fresh test the app says so plainly instead of showing a green "Approved".
— 2026-12-09

**A search workflow works for any search word — 2026-12-09**
A workflow that searched for one word and read the first result's title kept the word you recorded inside what it reads, so searching for anything else failed. What a step reads is now left as recorded, and only the search word changes.
— 2026-12-09

**A star or extra space in a field name no longer stops a run to ask — 2026-12-09**
"Repository name *" and "Repository name*" were treated as different fields, so a run paused to ask which one was meant, and then asked again at the next step. They now count as the same field, and an answer you give is used by every step that names that field.
— 2026-12-09

**A run that didn't finish now says why, and questions are no longer logged as failures — 2026-12-09**
A failed run showed only "Didn't finish" with no reason, and the audit labelled it "unknown". The run now gives one plain sentence about what went wrong, the audit names the kind of problem, and a run that only paused to ask you something is no longer counted as failed. The test card also says plainly when a test can do something that cannot be undone.
— 2026-12-09

**Smaller clean-ups from the live test — 2026-12-09**
The question counter now matches the number at the top, a failed run leaves a line in the chat when you press Done, and "Run again" on a workflow that cannot be undone shows your values first instead of starting at once. The unverified sign-in row has a "Sign in again" button, the expired sign-in card says to use the same account you recorded with, and the "no fix" card starts with the cause. The app's own edit counter is now called "draft" so it is not confused with the version your admin releases.
— 2026-12-09

**Runs that worked now always say so in the admin's audit — 2026-12-09**
When a run ended while another report was still being sent, its "worked" line was dropped, so the admin saw a start and a finish but not whether it succeeded. The run now waits for the earlier report and then sends its own. The audit shows a result for every run.
— 2026-12-09

**The sidebar now says when the admin has released a workflow — 2026-12-09**
After the admin released a workflow, the app kept saying "Approved, waiting for release", so nobody knew it was live. Syncing now checks with the company and updates the note to "Approved, released". If you send a newer version it goes back to waiting until it is released again.
— 2026-12-09

**The browser address bar no longer shows the wrong site — 2026-12-09**
A new workflow's browser could show one website while the address bar named another, and typing a new address could glue it onto the old one. The bar now follows the page you are really on, and clicking it selects the whole address so what you type replaces it. You can trust which site you are recording on.
— 2026-12-09

**A finished run now shows what it read, and where it saved its file — 2026-12-09**
A run used to say only "finished", with the values it read hidden in a small list. The chat now shows them, as a table when it read a table. A saved file shows its name with a "Show in folder" button instead of a long path with your computer's user name in it.
— 2026-12-09

**Capture a whole table or list while recording — 2026-12-09**
Recording could only read one piece of text, so a forecast table or a top-ten list could not be captured. There is now a "Capture a table or list" button: click anywhere in it and every row comes back as a table, which can be saved as a spreadsheet. If you only captured a heading, Conxa now warns you and suggests the table button.
— 2026-12-09

**Run chats are clearer and safer — 2026-12-09**
The button that starts a run was called "Done" and is now "Run now". Old requests in a chat no longer keep a live button that could start a run by mistake, and running the same workflow again reuses its chat instead of adding another with the same name. The live steps now use the same names as the workflow card instead of "Clicking a button".
— 2026-12-09

**Questions and step names read in plain words — 2026-12-09**
A step that only reads a value was sometimes described as "pick one repository", which was wrong. Questions now say "Extended forecast for" instead of a code-style name, a search shows as typed ("markdown parser"), and a question about a version page asks whether you mean that exact version or the newest. A row of repeated scrolls shows as one line on the workflow card.
— 2026-12-09

**The test check card can bring the page back, and the dashboard reads more honestly — 2026-12-09**
When a test asks you to check the result, a "Show me the page" button brings the browser back. In the dashboard the "Approvals" page is now called "People", the headline no longer says "All good" beside a failed run or an offline computer, the people count no longer flashes 0, the approver is named, and run lines show the published version. The same person now shows the same name in the app and on the dashboard.
— 2026-12-09

**Work sent from the Default group now shows on the admin Workflows page — 2026-12-09**
When a team member approved a workflow while it sat in their built-in Default group, the admin had no way to find it: the Workflows page only listed named groups. The Default group now appears there as soon as it holds a workflow, so the admin can open it and release it to a group.
— 2026-12-09

**When an approved workflow can't be sent to the admin, Conxa now says why — 2026-12-09**
If sending an approved workflow to your admin failed, the app only said it would try again later, so nobody could tell what was wrong. The message now includes the reason, and a missing passing test is named as such instead of being reported as a version clash. It helps you see at once why a workflow is not showing for the admin.
— 2026-12-09

**Approved workflows now actually reach the admin — 2026-12-09**
When someone pressed Approve, the app tried to look up the workflow's earlier versions without saying which workflow it meant, so the cloud refused and nothing was sent. The admin therefore saw nothing, and the app only promised to try again later (and would fail the same way). The app now names the workflow, so the approved version arrives in the admin's list straight away.
— 2026-12-09

**New workflow now feels like a chat — 2026-12-09**
Starting a new workflow showed a text box and a Next button, which felt like filling in a form. Now you type the name in a message bar at the bottom and send it, like a chat. Your name appears as your message, and Conxa answers in the conversation, including when a name is already taken.
— 2026-12-09

**Investor deck updated for the new plan — 2026-12-09**
The investor slides still described the old pitch and asked for ₹4 Cr. A new copy now says Conxa learns a task once and runs it on the office's own computers. It targets accounting firms and stockbrokers first, and asks for ₹2 Cr ($200K). The old file is untouched.
— 2026-12-09
