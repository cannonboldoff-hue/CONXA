# What went wrong: "Github raise issue" build-and-test session — 2026-12-08

Source: one chat in the Builder, from recording (3:35 PM) to the second failed test (6:37 PM). Each item says what the person saw, why it is wrong, and where the fix probably lives. Items are ordered by how much they hurt the person.

---

## A. The run can never pass (blocking)

### A1. "Different every time" for the repository was not applied to the step that picks the repository
- **Seen:** The person answered that the repository is *different every time*. "repository" became an input, and the test was given `Cannonbold2412/CONXA`. Step 2 still looked for the recorded link: technical details show `target: {"role":"link","text":"kndemo9970/provider_website"}`.
- **Why wrong:** The answer created an input that no step uses. The click still hunts for the old repository's name, so it fails for any other repository. The person's explicit answer is exactly the "person's explicit act" that allows `parameterize_click_text` (`editor/workflow_mutations.py:1558`), yet it never ran.
- **Fix direction:** When a person says a picked value changes every time, the step whose words are that value must follow the input (same way `rebind_searched_clicks` / `bind_suggestion_picks` work in `compiler/build.py`). Add a test: answer "different every time" → step 2's target text is bound to `{{repository}}`.

### A2. Even with A1 fixed, clicking "Top repositories" is the wrong way to reach a repository
- **Seen:** Step 2 is "Open the repository from the top repositories list" on github.com's home page.
- **Why wrong:** That side list shows only a few recent repositories of whoever is signed in. A repository from another owner, or one not used lately, is not there. The click already has a check "page address changes", and the new address (`github.com/kndemo9970/Provider_Website`) contains the input value word for word.
- **Fix direction:** This is the person's own suggestion and it is right. At compile, when a click leads to an address that contains an input's value, offer (or build) "open `https://github.com/{{repository}}`" instead of the click. Steps 1–2 (open home page, click shortcut) then collapse into one "open the repository page" step. This needs an owner decision, because today "chat never re-points a step" and the compile rules do not allow this rewrite.

### A3. The diagnosis blamed the wrong thing
- **Seen:** "both of the ways it recognises that link came back empty, even though a repository link was visibly on the page … the evidence doesn't tell me which half is off (the link's wording, or the fact that it now sits inside the side panel)."
- **Why wrong:** The evidence is clear: the step searched for `kndemo9970/provider_website` while the run was given `Cannonbold2412/CONXA`. The failure explainer never compared the step's target text with the run's inputs. It sent the person on a hunt for "what changed on the website" when nothing did.
- **Fix direction:** Before guessing about page drift, the failed-run explainer should check: "does the step's target text equal a recorded value that is now an input with a different value?" If yes, say so plainly and propose binding the step to the input.

---

## B. Chat agreed with the fix but would not do it

### B1. "I can't prepare that change for you automatically", while it had the exact change written out
- **Seen:** Chat agreed with the person, then said it cannot make the change and offered "Open step 2 in Human Edit". The technical details below the same message contain the exact change: "Replace this click … with a navigate to `https://github.com/{{repository}}`".
- **Why wrong:** This breaks "Both paths reach the same result": a non-technical person is pushed into Human Edit to do something chat already worked out. The rule "chat never re-points a step" was meant to stop the AI from inventing selectors. Swapping a click for "open this address with the person's input" uses no selector at all.
- **Fix direction:** Add a chat edit that turns a click into "open address" built only from the address the recording saw, with the input value put in by code. It goes through the normal Confirm card and Apply. Needs an owner decision on the "re-point" rule.

### B2. "It takes effect only when you press Apply", said about Human Edit
- **Seen:** Same reply. The sentence belongs to a Confirm card, but this reply only offers a button to open Human Edit.
- **Why wrong:** The person looks for an Apply button that does not exist here.

### B3. The test ran again with nothing changed
- **Seen:** At 6:37, "Let's test it" → the same inputs → the same failure at the same step after 26 s.
- **Why wrong:** No change was made between the two tests, so the second failure was certain. It wastes the person's time and looks like the product is stuck.
- **Fix direction:** If the workflow has not changed since a failed test and the same inputs are used, warn first: "Nothing has changed since the last failed test. It will most likely fail the same way."

### B4. The same question is asked again after it was answered
- **Seen:** "The try-out couldn't find the repository on the page. Did you type the right thing?" was answered at 6:26 ("Keeping the value — looking at the steps"). After the second failure, the same question comes back and blocks the workflow ("1 question needs you").
- **Why wrong:** The person already said the value is right. Asking again with no new facts feels like a loop.

---

## C. The "list of issues" answer was handled late and left a mess

### C1. The person's first answer ("a list of issues") was not built in
- **Seen:** Before the build, the person chose "A list of issues given each time". Version 2 was built as a single issue. Only after "That's everything" did chat come back with "Following up on what you told me earlier…" and propose the loop.
- **Why wrong:** The answer was asked first and ignored by the build. The person had to Apply a second change to get what they had already asked for.

### C2. After the loop, title and description are asked twice
- **Seen:** The loop proposal said "The title and description you type would come from that list instead of being asked for once." Version 3 still lists the inputs "add a title", "type your description here" **and** "issues". The test form fills both: "Add a title: Second · Type your description here: QA2 · … · Issues: Second | QA2".
- **Why wrong:** It does not do what the card promised. The person fills the same thing twice and cannot tell which one is used.
- **Fix direction:** When the loop is applied, remove the single-value inputs the list replaced.

### C3. Version 3's step list looks broken
- **Seen:** "4 Repeat for each entry · 5 Scroll down the new issue page · 5 steps · 2 checks". The check after "Click New issue" (4a) is gone. A "Scroll down the new issue page" step sits *after* the loop, where there is no new issue page any more.
- **Why wrong:** The scroll step belongs inside the loop or should be dropped. It also raises the question of whether the loop range (steps 4–9) was right.
- **Check also:** After "Create", GitHub shows the new issue's page. The next round's "Click New issue" must work from there. This was never tested, because every test stopped at step 2.

### C4. The follow-up message reads badly
- **Seen:** "Following up on what you told me earlier: Answering your note about creating a list of issues each time."
- **Why wrong:** Two lead-ins stuck together. It also comes right after "That's everything", which said the opposite.

---

## D. Questions and counts that don't add up

### D1. "I have 3 quick questions" — then 2 appear
- **Seen:** The summary says 3 questions. Only "How can we tell it worked?" and "Which of these are different each time…?" follow. (The "cannot be undone" question came earlier, during the build.)

### D2. "Which of these are different each time?" is asked after the inputs were already announced
- **Seen:** The message before already said "The test will ask you for 'add a title', 'type your description here', and 'repository'." The question then lists only title and description, not repository.
- **Why wrong:** It is either redundant or contradicts the earlier answer about the repository.

### D3. "That's everything" after a failed test
- **Seen:** At 6:26, right after the failure, chat says "That's everything. Here's the workflow as it stands, saved as version 3" and shows an unchanged card.
- **Why wrong:** That is the "questions finished" message. After a failure, the person needs to hear what broke, not "that's everything".

---

## E. Plain-language slips (CLAUDE.md: default wording is plain)

| Where | Text shown | Problem |
|---|---|---|
| Input names | "add a title", "type your description here" | The field's grey hint text used as a name. Should be "Issue title", "Description". |
| Step list | "5 Focus add a title" then "6 Type into 'Add a title'" | A separate "focus" step means nothing to a person. Hide it or merge it into the typing step. |
| Fix card button | "Open step 2 in Human Edit — … both of the step's lookup signals matched zero" | Internal diagnosis text leaked into a button label. |
| Failure card | "The element this step needs wasn't found on the page." | "element" is jargon. Say "the link" or "the button". |
| Build summary | "one click and two other actions, because they were repeats or things the screen did on its own" | Vague. Say which ones, or leave it out. |
| v3 inputs | "issues" | Lower-case, and no hint that it is a list. |

---

## F. Speed

### F1. The first failure took 1 min 47 s to report a missing link
- **Seen:** The first test failed at step 2 after 1 min 47 s. The second, identical failure took 26 s.
- **Why wrong:** The person waits almost two minutes for a link that was never going to appear. Worth checking what took the extra time (a cold start, the recovery steps, or long waits).

---

## Suggested order of work

1. **A1** — bind the repository click to the input when the person says "different every time". Without it no workflow with a changing pick can work.
2. **A3** — teach the failure explainer to spot "step looks for the recorded value, run was given a different one".
3. **C1 + C2** — build the list answer into the first build, and drop the replaced single inputs.
4. **A2 + B1** — owner decision: may compile or chat turn a click into "open this address with the input in it"?
5. **B3, B4, D1–D3, C3, C4, E** — wording and flow fixes.
6. **F1** — measure the slow first failure.
