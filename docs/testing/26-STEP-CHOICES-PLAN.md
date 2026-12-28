# Step choices: just once, sometimes, every time (plan, 2026-12-26)

Owner decisions of 2026-12-26 this plan builds:

1. The run closes no popup by itself, cookie banners included. Only an advert, recognised by its structure, may be moved out of the way.
2. Every step has one of three choices: "Just once", "Sometimes", "Every time". Ordinary steps are "Every time" and nobody is asked.
3. Repeated questions of one kind are one card with a row per step.
4. While a workflow runs no AI is used. Something that was not in the recording is handed to the person, what they do is recorded, and they say how often it should be done.
5. A sign-in popup goes to the saved login address and the run resumes (already built, kept).
6. "Let AI answer" stays as it is.

## What is reused

Line numbers are of the tree on 2026-12-26 and move as the work goes on.

| Need | Already there |
|---|---|
| Name the popup in the way | `runtime/app/dismiss_patterns.js::popupInTheWay` |
| Refuse a recorded close on a sign-in or a choice | `dismiss_patterns.js::onlyPersonAnswers` |
| Hand the page to the person, wait for Done, park | `runtime/app/handover.js::arm`, `run.js::waitForPerson` (997), `server.js` hand-over resume (1824) |
| Run a small list of steps as real steps | `run.js::runForkOption` (2363) |
| Skip a missing step only when the next one is there | `run.js::skippableStep` (2590) |
| Record a person's actions | `conxa_compile/recorder/bridge.js` (page side), `recorder/session_payloads.py::_consume_payload_sync` (2233) |
| Turn events into steps without a model | `compiler/build.py::compile_skill_package(segment=True)` (2501) with the model passes off |
| Steps into what the runtime reads | `skill_package_builder_saved_skill.py::_saved_step_to_execution_step` |
| "Close it if it shows up" as a step | `editor/popup_mutations.py::confirm_optional_interstitial` (726) |
| A card with ticks | `clarify.py` `prefilled` question, `CompileClarifyCards.tsx::ClarifyQuestionBody` |
| An answer that waits for the admin | `POST /workflows/{gen}/popup-answers`, `conxa_core/popup_answers.py` |

## Status, 2026-12-26

All six phases are built and tested with tests only. Nothing was tried in the app or on a real site. A recorded hand-over (text typed, a button in a frame, a button on the popup) was turned into steps by the app's code and run again on a page (`runtime/test/unit/test_learned_steps.js`, `conxa-cloud/tests/test_learned_steps.py`).

## Phases

**1. Nothing closes itself.** Delete the cookie-notice closer, its word lists and its tests. Delete the Escape fallback from the builder. Hide an advert layer only when it is an ad network's own frame; nothing is pressed.

**2. One card per kind.** Two or more "can't be undone" questions become one card with every row ticked. Two or more "how often does this show up?" questions become one card with a choice per row. One question stays as it is. Each row names the page and the button. Each step keeps its own answer behind the card, so everything that reads an answer per step still works. Practice demos keep single cards, because their answers are fixed.

**3. The three choices when building.** The popup question offers the three choices. "Just once" removes the step. "Sometimes" closes it if it is there and does not wait. "Every time" waits a few seconds and carries on if it is missing. A "sometimes" popup that opens late is closed when it is found in the way of a later step.

**4. Record what the person does in a hand-over.** The recorder's own page script listens while the hand-over is open. After Done, the bar asks "Just once", "Sometimes" or "Every time". If something that can't be undone was pressed it asks one more time. The app turns the events into steps with the recorder's and compiler's code, no model. The next run does them.

**5. Memory belongs to a version.** Popup answers, skips, picks and learned steps are kept with the workflow version and dropped when a new one is installed. A popup answer is used only when title, text, buttons and numbers are all the same.

**6. Documents.**

## Edge cases and what happens

| Case | Result |
|---|---|
| The person did the failed step themselves during the hand-over | It is not done again |
| The person also pressed the step's own button while dealing with a popup | It is not pressed again, and nothing is kept |
| Something is done after Done, before the questions are answered | Nothing is kept, and the person is told |
| The page sends something a moment after the press | It counts: the second question is asked |
| A recorded close meets another popup | It is left open and named; the person is asked, or the run stops |
| A workflow built before 2026-12-26 has a recorded close | It closes no popup until "Build again" |
| Steps that only make sense with the page's words (a row, a link, numbers in a name) | Kept on this computer, never sent |
| The hand-over included a password, a one-time code or a card detail | Nothing is kept, and the person is asked again the next time |
| A press was seen that the recorder could not describe | Nothing is kept |
| Something was done in a tab opened during the hand-over | Nothing is kept: tab numbers would no longer match |
| The page's own script pressed something | Dropped, as in a recording |
| The app closed before the events were turned into steps | They are turned into steps before the next run |
| The turned-into-steps code finds a step that can't be undone and the person did not confirm it | Nothing is kept |
| A learned step's element is missing | The run stops at it, as at any step |
| Something that can't be undone was already pressed | Never pressed again; the run goes on or stops |
| Nobody is watching and there is no saved answer | The run stops and names the popup |
| Dry run, loop, list row | Nothing is learned and nothing is asked |

## Questions for the owner

| Question | Safe choice built now | Recommendation |
|---|---|---|
| An ordinary step marked "Sometimes" is missing and the next step is not on the page either. Go on? | Stop | Keep. Going on could give a wrong result nobody sees |
| A step that can't be undone is missing. Go on? | Stop | Keep |
| "Can't be undone" is unticked by the person. Does Conxa then treat it as undoable? | It stops asking, but still never repeats it | Keep |
| What a person typed in a hand-over: may it be sent to the admin with the steps? | No. Those steps work on this computer only. Text typed into a popup question is still sent, as today | Keep, and later ask the person whether it may be sent |
| A popup text that changes daily (a date in it) is a new popup every day | Ask each time | Keep until pilots complain |
