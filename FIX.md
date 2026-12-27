# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The app can download its own parts again — 2026-12-27**
After the move to the faster download route, the app said it could not update, and a brand new install would have been stuck. The faster route was turning the app away. The app now says who it is and gets through, once this change is published.
— 2026-12-27

**The demo video instructions are now in two parts — 2026-12-27**
One long set of instructions covered the whole demo video on a single computer. It is now two: one to film on the staff computer, and one for the admin's computer that films the last shot and makes the finished video. Each part can be handed over by itself, and the video shows both sides of Conxa as a real company would see them.
— 2026-12-27

**Saved files are now sorted by workflow — 2026-12-27**
Files that Conxa downloaded landed loose in your Downloads folder, mixed with everything else. They now go into a Conxa folder there, with one folder for each workflow. This includes runs that start on a schedule, which reach this computer with the next update of the Conxa engine. You can find a workflow's files in one place.
— 2026-12-27

**Updates download again — 2026-12-27**
After the switch to the faster route, the app refused every update because a safety check value was missing. The faster route was turning our server away, and it now gets through. The app can again confirm a download is genuine before installing it.
— 2026-12-27

**Downloading and updating Conxa can be much faster — 2026-12-27**
Downloads were so slow that a first install could take hours. Conxa can now fetch its files through a free, faster route. It takes effect once that route is switched on and this change is published.
— 2026-12-27

**The emailed sign-in link works on a shared computer — 2026-12-27**
If someone else was already signed in when a new person opened their emailed link, the page could stay on "Signing you in" for ever. It now signs the other person out and then signs the new person in. Found by reading the code, not yet tried on the live website.
— 2026-12-27

**A Google search no longer ends up in a workflow — 2026-12-27**
You searched Google to find Wikipedia, and the workflow kept the search as steps. Conxa had not noted which page the search result opened, so it left everything in. It now works that out from what you did next, and the workflow opens the site directly. Build an older workflow again to clean it up.
— 2026-12-27

**The sign-in message is short and comes once — 2026-12-27**
Before recording, Conxa showed a long paragraph about signing in, sometimes twice. It now says one thing: please sign in, and recording starts by itself once you're in. Pressing start twice no longer opens a second sign-in.
— 2026-12-27

**New people are emailed a link that signs them in — 2026-12-27**
Someone you added had to set up a password before they could start. They now get an email with a link that signs them in by itself: an admin lands on the dashboard, staff see Open Conxa or Download Conxa. The link works once and lasts seven days.
— 2026-12-27

**Report a problem from the workflow chat — 2026-12-27**
The button to report a problem was only on finished runs. It is now also in the chat where you set up a new workflow, and from there the report already names that workflow. Nothing is sent until you press Send.
— 2026-12-27

**The side panel says the sign-in once — 2026-12-27**
A workflow's side panel named the same account twice, under "Apps it uses" and under "Sign-in". It now shows one line, "Sign-in", with the app name below. There is less to read.
— 2026-12-27

**Fixes found while redoing the practice lessons — 2026-12-27**
A workflow could fail for a new customer because it looked for a page heading with the old customer's name in it. The billing lesson could not work out its own recording. Approving a practice run also said it had gone to your admin, when it had not. All three are fixed, and question numbers no longer skip.
— 2026-12-27

**Permission questions are asked once, on one card — 2026-12-27**
Conxa asked "should someone approve this?" again and again, once for each step, and asked twice about sending a quote. It now lists all the steps that cannot be undone on one card, and you tick the ones that should ask permission. Sending is asked about only once.
— 2026-12-27

**Running five tasks at once is noted for later — 2026-12-27**
You asked for five chats to run tasks at the same time. It is now on the to-do list, to be done later. Nothing changed: tasks still run one at a time.
— 2026-12-27

**The practice guide no longer freezes when a test fails — 2026-12-27**
When the practice test did not pass, the screen stopped taking clicks. It now says so and lets you leave. Choosing a file to attach now opens your Downloads folder. Why that practice test failed is not yet known.
— 2026-12-27

**Saved files now go straight into Downloads — 2026-12-27**
Files a task saved were tucked inside a Conxa folder, with one more folder for each task. They now go straight into your Downloads folder, and a file already there is never replaced. Conxa also keeps its own copy, saved files for 7 days.
— 2026-12-27

**Conxa now offers a tour after an update too — 2026-12-27**
A person opened Conxa and saw no guide, because Conxa only offered it on a computer that had never run Conxa. It now asks "Would you like a short tour?" once, also after an update. Saying no takes you straight to your usual screen.
— 2026-12-27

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

