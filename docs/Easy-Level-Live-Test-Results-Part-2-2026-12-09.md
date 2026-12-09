# Easy-Level Live Test: Results, Part 2 (2026-12-09, evening)

This is a separate file from Part 1 (`Easy-Level-Live-Test-Results-2026-12-09.md`). Bug and UX numbers continue from Part 1 (which ended at BUG-10 and UX-12).

Header: app version 1.2.13 (app restarted before this session, window reopened small, then maximised) · Windows 11 · tester Claude · 19:27 to 19:48 IST · employee kirannandi01234@gmail.com · test GitHub account kndemo9970

## Test log (this session)

| ID | Result | Runs | Notes |
|---|---|---|---|
| WF-E2c (Open Library search, read availability) | fail on input change | 0 of 1 test with a new search word | Works only for the word that was recorded. See BUG-11. |
| WF-E3a (create GitHub repository with README) | not finished, blocked | 0 | Recording worked and created a real test repository. The test run failed once, then stopped at a sign-in that expired. Needs you to sign in again. See BUG-12 to BUG-14. |
| WF-E2a, E3b, E3c | not run | | Blocked behind WF-E3a for now. |
| RC-E1a to RC-E3c | not run | | RC-E1a happened by accident during WF-E3a (the repository name check stopped working), see BUG-13. |

Still open from Part 1: BUG-02 (sidebar status stays "Approved · waiting for release") also survived an app restart. The sidebar still showed it for all five released/approved workflows.

## Bugs

### BUG-11 Search workflow only works for the word that was recorded
Severity: S2   Area: app (compile) / runtime   Found in: WF-E2c
Steps: 1. Record: search Open Library for "dune", capture the first book's title and its "Borrow" label. 2. Answer "Different every time" for the search word. 3. Test with the word "foundation".
Expected: the test finds the first result for "foundation" and reads its title.
Actual: the test ran about 2 and a half minutes, then failed at step 2 ("Take the book's title from the results page"). The technical details show the step looks for a heading whose text is the search word (`{{book_search_term}}`) with the recorded title "Dune" as a backup. A search for "foundation" does not return a heading that says exactly "foundation", so it fails. The app asked "Did you type the right thing?" and, when I said yes, its own answer was "No fix I'm sure about" and told me to fix it by hand in Human Edit. So any search with a different word fails, which is the whole point of the workflow.
Evidence: test card at 19:34 with Technical details open (Page URL openlibrary.org/search?q=foundation, step intent target text `{{book_search_term}}`); the app's own explanation message at 19:35.
Repeats: 1 of 1 (the failure is explained by the step itself, so I did not repeat it).

### BUG-12 Test stops to ask about a label that differs only by a space
Severity: S2   Area: runtime   Found in: WF-E3a
Steps: 1. Run the test of the repository workflow. 2. Watch the app.
Expected: "Repository name *" and "Repository name*" are treated as the same thing, as the map says for a harmless label change.
Actual: the test paused at step 2 and asked "Step 2 uses 'Repository name *'. The page no longer shows it. What it shows now... Is this the right one?" It then asked the same thing again at step 3 (it did not remember my first answer within the same test). On a real run with nobody watching this would stall the run.
Evidence: app screenshots at 19:40 and 19:41; two "Paused, a popup needs your decision" lines in the chat.
Repeats: 1 of 1 test (2 questions).

### BUG-13 The create button does nothing and the app blames the wrong thing
Severity: S3   Area: runtime / app   Found in: WF-E3a (also covers RC-E1a by accident)
Steps: 1. Test the repository workflow with the name "conxa-qa-easy-e3a-t1". 2. Say "Yes, go ahead" at the confirm question.
Expected: the repository is created, or the run waits for the name check and tells the person what is wrong.
Actual: GitHub's name box showed "Couldn't check availability" in red. The click on "Create repository" ran but the page stayed on github.com/new. The test failed after 3 minutes 5 seconds with "the page did not end up where it should have" (state_changed check). The app's explanation then said the run "typed nothing into the name box", but my screenshot at 19:42 shows the name was typed. Its suggested fix (give the name a default) would not help. The most likely real cause is the name check failing (possibly because the saved GitHub sign-in had already expired, see BUG-14).
Evidence: screenshot 19:42 (name typed, red "Couldn't check availability"); failure card with technical details "Step 9 (click) failed ... Verification failed: state_changed, Page URL: https://github.com/new"; app explanation at 19:44.
Repeats: 1 of 1.

### BUG-14 Saved GitHub sign-in expired within minutes
Severity: S2   Area: app (saved sign-ins)   Found in: WF-E3a
Steps: 1. Record on github.com while signed in (19:35). 2. Run a test of the same workflow (19:46).
Expected: sign-in still valid, or a plain warning in advance.
Actual: test paused with "A sign-in expired during the test. Your saved sign-in to GitHub has expired." The message itself is plain and offers "Sign in and test again", which is good. The new test copy opened a GitHub sign-in page with an empty password box. I stopped here, because I must not type passwords.
Evidence: screenshot at 19:47.
Repeats: 1 of 1.

### BUG-15 Workflow version jumps with no action from the person
Severity: S3   Area: app   Found in: WF-E3a
Actual: the same workflow went from "version 4" to "version 8" within about 5 minutes (19:39 to 19:46). After a "Dismiss" click on a proposed change, the app also rebuilt the workflow on its own and said "Your answers added 1 step... saved as version 8". Together with BUG-06 (three different version numbers), nobody can say what version is live.
Evidence: version labels on the workflow cards at 19:39 and 19:45.

### BUG-16 Question counter does not match
Severity: S3   Area: app   Found in: WF-E2c, WF-E3a
Actual: "3 questions need you" next to "Question 1 of 2"; later "Question 4 of 4" for a test question.

## UI/UX improvements

### UX-13 "Tests don't publish anything" is not true for tests that create things
Screen: app, test inputs card   Role: author   Found in: WF-E3a
Problem: the card says "Builds a fresh test copy first. Tests don't publish anything.", but a test that goes past the confirm question really creates the repository on GitHub.
Suggestion: say plainly "This test can create a real repository on GitHub. You will be asked before it happens."
Impact: high

### UX-14 Long technical sentences in the app's own explanations
Screen: app, failure explanation   Role: author
Problem: the paragraph after the WF-E2c failure is clear but long (about 150 words) and names "Human Edit" as the only way out, with no button that opens the right step (there is an "Open step 2 in Human Edit" button, which helps).
Suggestion: lead with one sentence ("This search only works for the word you recorded") and a single "Fix this step" button.
Impact: medium

### UX-15 Review wording on the sign-in page after expiry
Screen: app, built-in browser   Role: author
Problem: after "sign-in expired", the pane shows the normal GitHub sign-in page. A non-technical person is not told whose account to use.
Suggestion: show "Sign in as kndemo9970" (the account recorded with) above the page.
Impact: low

What worked well (keep): the questions after recording were excellent for the repository workflow ("What should happen if the repository name is already taken?" and "Click Create repository can't be undone. Should someone approve it before it happens?"). The run really did stop and ask me before the undoable click. The Open Library test input showed clean text ("dune"), unlike the GitHub search workflow in Part 1 which showed "markdown+parser".

## Things I created that still need cleaning up

1. GitHub repository `kndemo9970/conxa-qa-easy-e3a` (private, with README). Created during recording. I will only delete it after you say yes, because deleting a repository cannot be undone.
2. A second repository `kndemo9970/conxa-qa-easy-e3a-t1` may or may not exist. The test said the final click failed, but I could not check from my Chrome (not signed in to GitHub there). Please look for it when you sign in.
3. Open Library test run left nothing behind.

## What is blocked or left

1. You need to sign in to GitHub (account kndemo9970) in the app's browser window, then tell me. The app is waiting on a sign-in page in that window.
2. After that: re-test WF-E3a, approve, release, run 3 times, then delete the test repositories (with your yes).
3. Then WF-E3b (Jira), WF-E3c (Shopify), WF-E2a (Google Forms), and all nine recovery breaks.
