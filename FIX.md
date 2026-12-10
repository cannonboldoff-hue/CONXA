# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Signing in on My applications no longer opens a second login window — 2026-12-10**
After you signed in to an application such as Jira, Conxa accepted the sign-in but then opened the login page again and said "Could not confirm the sign-in", even though it had worked. Now, once you have signed in, Conxa checks the new sign-in normally and tells you it is signed in at once. The window only opens fresh when you press Sign in, as before.
— 2026-12-10

**Sign-in browser can be closed, and Google stays signed in — 2026-12-10**
After pressing Sign in on My applications, the sign-in browser could only be folded away, so Conxa kept waiting and said "busy" the next time. The browser now has a ✕ at the top right: it closes the browser, cancels the sign-in and says "Sign-in cancelled. Nothing was changed." Also, signing in to an application such as Jira no longer logs you out of Google first, so "Sign in with Google" works with one click.
— 2026-12-10

**My applications now follows what the company has set up — 2026-12-10**
When an author or the admin added an application to a group after you had received its workflows, your My applications page never heard about it, so you could not sign in to it. Now every sync also brings the group's current list of applications from the company, adds the new ones and drops the ones the admin removed. You only ever see the applications of groups you are allowed to run, and your saved sign-ins are not touched.
— 2026-12-10

**Signing in to an application is faster and no longer ends with a false warning — 2026-12-10**
After you signed in to an application such as GitHub, Conxa checked the sign-in three times, which was slow, left an empty browser window open and sometimes still said "Could not confirm the sign-in". Now it checks once, closes the browser window when you are done, and the page shows "Signed in" straight away. If a check cannot be done because the site was slow to answer, Conxa no longer treats that as a failed sign-in, and the message now says what to do next.
— 2026-12-10

**Sign in on My applications now opens the window for every application — 2026-12-10**
Pressing Sign in next to an application (for example GitHub) did nothing when the first workflow of that group did not use that application. It then reported "Could not confirm the sign-in" a few seconds later. Now the window always opens for the application you picked, whichever workflow the group lists first.
— 2026-12-10

**Conxa's folder on your computer is now called ".conxa" — 2026-12-10**
Conxa kept your accounts, saved sign-ins and downloads in a folder named after its old working name. The folder is now simply ".conxa". The first time Conxa starts, it moves everything over and keeps your saved sign-ins working. If anything cannot be moved, it keeps using the old folder and tries again next time.
— 2026-12-10

**Lists now tidy untidy data and match oddly named columns — 2026-12-10**
When you run a workflow from a spreadsheet, Conxa now tidies extra spaces, small letters in tax numbers and a stray ".0" that Excel adds, before using each value. It finds the right column even when the name is only close, like "Name of Assessee", and it shows any row with a wrong value so you can type the right one or leave that row out. A column Conxa only guessed must be confirmed by you before anything runs, and the AI is asked only about what Conxa could not work out itself.
— 2026-12-10

**Sign in on My applications always opens the browser — 2026-12-10**
Pressing Sign in next to an application used to do nothing visible when its saved sign-in still worked. Now it always opens the browser on a signed-out page so you can sign in again, saves the new sign-in, and then checks it. A Check no longer starts if you cancel or Conxa is busy.
— 2026-12-10**
On the My applications page, pressing Sign in could also start a Check on that website, even when the sign-in had not finished (for example when Conxa was busy). Now a Check follows only after you have really signed in.
— 2026-12-10

**Stop works while a run waits for you to sign in, and the card says so — 2026-12-10**
A run that was waiting for a sign-in showed only "Getting started…" for ten minutes, and pressing Stop did nothing. It now tells you which website to sign in to, Stop ends the wait straight away, and a run only asks you to sign in to the websites its workflow really uses (the euro-rate workflow no longer opens GitHub).
— 2026-12-10

**A "confirm before" step now asks you instead of failing — 2026-12-10**
Workflows like "Create repository" stopped with "Something went wrong at this step" and never asked the question they promised. They now show "Go ahead?" with Yes and No, and a Yes carries on. Saved files are also copied to a "Conxa" folder inside Downloads, named after the workflow, so you can find them.
— 2026-12-10

**Pop-ups that only show once now get a question — 2026-12-10**
A step that clicks "Not now" or "Close" on a one-time pop-up passed its test but failed on every real run, because the pop-up was gone the second time. The app now asks "Should it be skipped when that is not there?" while you answer questions, and after a failed test it points out other steps that could fail the same way. The "I checked, it worked" button on a test now always shows what you should check first.
— 2026-12-10

**A released workflow that keeps failing now says so — 2026-12-10**
After you sent a workflow to your admin and it was released, the list still showed a calm "Approved · released" even when every real run failed. It now shows "Released · recent runs failing" once the last three runs on your computer have all failed. The audit page also lists each run once, not two or three times.
— 2026-12-10

**You can say "I meant the table under it" when a read grabbed a heading — 2026-12-10**
A workflow meant to save a forecast table sometimes saved only the title above it, and the only fix was to record again. The question now has a third answer, "I meant the table or list under it", and the workflow then reads every row of the table just below that heading.
— 2026-12-10

**The company dashboard and audit page read in plain words — 2026-12-10**
The dashboard no longer says "Released" before you release a workflow, no longer says "Mostly good" above a failed-run count, and says "1 person" instead of "1 people". Each run in the audit page is one sentence ("Ria's run of 'quote' did not finish: it needed a sign-in") with the technical details one click away. Chat messages from earlier days now show the date, and People lists groups with commas.
— 2026-12-10

**A new "My applications" button shows where you are signed in — 2026-12-10**
In Chat, under "My workflows", there is now a "My applications" button. It lists every application your workflows use. Each application has its own "Check" button (it spins until the answer is in, and you can check several at once), its own "Sign in" button, and a "Last checked" time; each group also has "Check all". A check really visits the website to see if you are still signed in, and Conxa does this for every application once each time it starts. When you sign in, the browser slides in beside the page with the left menu still open. Click any other button on the left and the browser tucks away; come back to "My applications" (or to the chat a browser belongs to) and it is there again.
— 2026-12-10**
In Chat, under "My workflows", there is now a "My applications" button. It lists every application your workflows use and says whether this computer is signed in to each. Press "Sign in" and the browser slides in beside the page, narrower, and the left menu stays open. Sign in there and it is saved. Click any other button on the left and the browser tucks away so you see that page; come back to "My applications" (or to the chat a browser belongs to) and the browser is there again.
— 2026-12-10

**You can sign in during a test, then it carries on — 2026-12-10**
While a test ran, the built-in browser was locked, so when a sign-in page appeared (at the start or because a session ran out halfway) you could not click anything and the test just ended. The sign-in page is now unlocked for you, the test waits while you sign in, then locks the page again and continues from where it stopped. If you do not sign in within ten minutes, the test stops with the usual "sign in, then run again" message.
— 2026-12-10

**An update now brings the new engine in on the same restart — 2026-12-10**
After Conxa updated itself, it opened with the old engine and only picked up the new one downloaded in the background, so you had to restart a second time. The big part of the engine now comes inside Conxa itself, so it updates together with Conxa and nothing large is downloaded at start-up. The small remaining part is fetched before Conxa opens, so one restart is enough. If you are offline, it opens as before.
— 2026-12-10
