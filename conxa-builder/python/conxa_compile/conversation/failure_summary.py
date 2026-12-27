"""One plain sentence for a failed test, for the conversation's failed-test card.

Pure: takes the runtime's error text and (when known) the evidence bundle's ``failure_kind``
and returns words a non-technical person can act on. The raw text stays on the card behind
"Technical details"; this is never a place to show it.
"""

from __future__ import annotations

import re

# Same causes the old test panel mapped (renderer WorkflowTests.tsx), first match wins.
_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"Executable doesn't exist", re.I), "The test browser isn’t installed. Restarting Build Studio should install it."),
    # The runtime's own sentence (errors.js) or Playwright's raw one: the tab or the whole test browser was closed (WF-15).
    (re.compile(r"browser tab closed before the step finished|Target (page|closed)|has been closed", re.I),
     "The test browser closed while this step was running. Run the test again."),
    # Before the timeout line: a covered click also ends in "Timeout ...ms exceeded", but the cause is the cover.
    (re.compile(r"Another element was covering|intercepts pointer events", re.I),
     "Something on the page was covering the button, so the click couldn’t land. A notice or pop-up may be in the way."),
    (re.compile(r"Timeout \d+ms exceeded", re.I), "The page didn’t respond in time."),
    (re.compile(r"net::ERR_NAME_NOT_RESOLVED", re.I), "That website’s address couldn’t be found."),
    (re.compile(r"net::ERR_CONNECTION|net::ERR_INTERNET_DISCONNECTED", re.I), "Couldn’t connect to the website. Check your internet connection."),
    (re.compile(r"Bound record matches more than one row", re.I), "More than one row on the page matches the item this step works on, so the test stopped instead of guessing which one to use."),
    (re.compile(r"Bound record could not be uniquely located", re.I), "The item this step works on isn’t on the page, so the test stopped instead of acting on a different one."),
    (re.compile(r"Ambiguous element resolution", re.I), "Couldn’t tell which of several matching elements to use. The page may have changed since you recorded it."),
    (re.compile(r"Element not found \(resolve miss\)", re.I), "What this step needs to click or fill wasn’t found on the page."),
    (re.compile(r"Containing frame could not be located", re.I), "The embedded section holding this element couldn’t be found. The page may have changed."),
    (re.compile(r"Element is disabled", re.I), "The element was disabled, so it couldn’t be clicked or typed into."),
    (re.compile(r"Tab not found", re.I), "The browser tab this step needs wasn’t open."),
    (re.compile(r"Verification failed:", re.I), "The step ran, but the page didn’t end up where it should have."),
    (re.compile(r"none of the candidate selectors appeared", re.I), "None of the expected results appeared on the page in time."),
    (re.compile(r"Authentication session was not captured", re.I), "Sign-in wasn’t completed or saved. Sign in again."),
    (re.compile(r"upload step has no file path", re.I), "This step needs a file to upload, but none was given."),
    (re.compile(r"is missing required input\(s\)|This workflow needs: |needs .+, but the value is empty", re.I),
     "This workflow needs a value that wasn’t given. Fill in every box on the test card, then run it again."),
    (re.compile(r"Skill not found", re.I),
     "Studio couldn’t find this workflow in its built copy. Choose “Build again”, then test it."),
    (re.compile(r"navigation_error|Page\.goto", re.I),
     "That start page can’t be reached. Check the address and your internet connection."),
    (re.compile(r"minimized or hidden", re.I),
     "The window showing the test browser is minimized or hidden, so the step could not be trusted. Bring Build Studio’s window back, then run the test again."),
    (re.compile(r"not showing the page at its normal size", re.I),
     "The test browser isn’t showing the page at its normal size, so the step could not be trusted. If Build Studio’s window is minimized, bring it back, then run the test again."),
    (re.compile(r"comes straight after a part the AI agent does on its own", re.I),
     "A step that can’t be undone comes straight after a part the AI agent does on its own, so the test stopped before anything ran. Put a normal step between them."),
    (re.compile(r"uses the AI agent more than \d+ times in one run", re.I),
     "This workflow uses the AI agent more than 5 times in one run, so the test stopped before the next one instead of running on. Remove or merge some of the parts the AI agent does on its own."),
    # The question's page is closed after a while; an answer after that has nothing left to act on (PG-18).
    (re.compile(r"waited too long for an answer.*may already have been done", re.I | re.S),
     "The run waited too long, so it ended there. Something may already have been done while it waited, so check the app before you run it again."),
    (re.compile(r"waited too long for an answer|has expired or was never opened", re.I),
     "The run waited too long for an answer, so it ended at that question. Nothing was done after it asked. Run it again to start from the beginning."),
    (re.compile(r"Execution cancelled", re.I), "The test was stopped before it finished."),
    (re.compile(r"Runtime tool call timed out", re.I), "The test stopped responding and was cancelled."),
]

_BY_KIND = {
    "ambiguous": "Couldn’t tell which of several matching elements to use. The page may have changed since you recorded it.",
    "not_found": "What this step needs to click or fill wasn’t found on the page.",
    "element_changed": "What this step clicks has a different name on the page now, so nothing was clicked.",
    "entity_not_found": "The item this step works on wasn’t found on the page.",
    "frame_not_found": "The embedded section holding this element couldn’t be found. The page may have changed.",
    "verify_fail": "The step ran, but the page didn’t end up where it should have.",
    # Deliberate stops: the run saw something it was never told how to handle and stopped on purpose.
    "decision_needed": "A popup showed up that asks a question this workflow has no answer for, so the test stopped instead of guessing.",
    "left_open_unclassified": "A panel was still open at the end and the test couldn’t tell whether it is just news or a question.",
    "couldnt_confirm": "The step ran, but nothing on the page confirmed it finished, so the test stopped instead of reporting success. Check it before running it again.",
    "bad_input": "One of the values given isn’t one this step can use.",
    "tab_not_found": "The browser tab this step needs wasn’t open.",
    # The test never started: Studio could not get the workflow ready to test. Not a result about the workflow.
    "package_build": "Studio couldn’t get this workflow ready to test, so nothing was run. Choose “Build again”, then test it.",
}
# The kinds whose cause is already known exactly: the kind decides the sentence, not a word in the message.
_KIND_FIRST = frozenset({"decision_needed", "couldnt_confirm", "left_open_unclassified", "bad_input", "tab_not_found", "package_build"})

# A download step that got no usable file. The runtime marks it bad input only to skip recovery, so the reason
# comes from its words, not the kind ("One of the values given..." named the wrong cause, WF-14). First match wins.
_DOWNLOAD = re.compile(r"Expected a file download at this step", re.I)
_DOWNLOAD_REASONS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"empty or incomplete", re.I), "The file downloaded empty or cut short, so the test stopped instead of using it."),
    (re.compile(r"did not finish downloading within", re.I), "The file took too long to download, so the test stopped waiting for it."),
    (re.compile(r"was cancelled|was interrupted", re.I), "The download stopped before the file was saved."),
    (re.compile(r"none arrived within", re.I), "No file started downloading at this step."),
]
_DOWNLOAD_OTHER = "The file couldn’t be downloaded."
# A read step whose element was there but empty. Also marked bad input only to skip recovery (BUILD-107 (3)).
_EMPTY_VALUE = re.compile(r"holds no value to extract", re.I)
_EMPTY_VALUE_SENTENCE = "The value this step reads was empty on the page, so the test stopped instead of using nothing."

# The runtime's other "bad input" stops (handlers.js, run.js, fork.js, resolution.js): each names its own cause instead
# of the one "one of the values" sentence (RT-19 (2)). First match wins; {0} is the pattern's first group.
_SETUP = "This step is set up wrongly. Open it in Human Edit, or choose “Build again”."
_BAD_VALUES: list[tuple[re.Pattern[str], str]] = [(re.compile(p, re.I), s) for p, s in (
    (r'No row shows "(.+?)" on the page', "No row on the page shows “{0}”. Check the spelling, then run it again."),
    (r'More than one row shows "(.+?)"', "More than one row shows “{0}”, so nothing was read. Use a value that matches only one row."),
    (r'only read the title "(.+?)"', "This workflow only read the heading “{0}”, not what is under it. It needs to be recorded again."),
    (r"isn't a valid choice for", "The value that answers a popup isn’t one of its buttons."),
    (r"is not one of the choices for", "The answer given for a popup isn’t one of its buttons."),
    (r"The popup changed", "The popup’s buttons have changed since you recorded it, so the chosen answer is no longer there."),
    (r'"(.+?)" is not one of: the choices on the page now', "The choice “{0}” is not on the page any more. Record this step again, or pick another choice."),
    (r"is not one of:|is not a valid subset of", "A value you gave isn’t one of the choices the page offers. Pick one of them, then test again."),
    (r'date box(?: ".*?")? now asks for "(.+?)"', "The website now asks for this date as “{0}”, which is not how it was recorded. The day and month could be swapped, so no date was typed. Record this workflow again."),
    (r"is not a valid date", "A date you gave couldn’t be read. Write it like 2026-09-25."),
    (r"accepts only one file", "This upload takes one file, but several were given. Give a single file instead of a folder."),
    (r"recorded download for this step didn't produce", "There was no file to upload, because the earlier download in this test didn’t produce one."),
    (r"address refers to .+ which has no value", "The page address needs a value that wasn’t given. Fill in every box on the test card, then run it again."),
    (r"needs .+, but the value is empty", "This workflow needs a value that wasn’t given. Fill in every box on the test card, then run it again."),
    (r"Row (\d+) of the table", "Row {0} of the table is missing a value. Fill in every column, then run it again."),
    (r"table of values for this loop is not a list", "The table of values couldn’t be read. Give one row per line with every column filled in."),
    (r"does not match the expected pattern", "The value read from the page isn’t in the form this step expects, so the test stopped."),
    (r"wait_until: waited \d+s", "The test waited for something on the page, but it didn’t happen in time."),
    (r"Clipboard: a paste is never replayed", "This step pastes from the clipboard, which is never replayed. Open it in Human Edit and type the words instead."),
    (r"Clipboard: (?:there is no text to copy|the clipboard is empty)", "There was nothing to copy or paste at this step."),
    (r"Clipboard: no valid name", _SETUP),
    (r"Clipboard:", "The browser wouldn’t let this step use copy and paste on this page."),
    (r"wait_until:|This drag has no|no valid output name|extract pattern is not a valid|no valid column names|max_iterations"
     r"|branch step has no options|outcome_fork step has no states|was not loaded for this run|cannot be called from here", _SETUP),
)]


def _bad_value(text: str) -> str:
    for pattern, sentence in _BAD_VALUES:
        match = pattern.search(text)
        if match:
            return sentence.format(*match.groups())
    return ""


# A part the AI agent did on its own ended without finishing (runtime server.js: "Agent span at step N ended (<code>): ...").
# The reason is known exactly, so it is said, not hidden behind the generic line (WF-13).
_SPAN_ENDED = re.compile(r"Agent span at step \d+ ended \((\w+)\):\s*(.*)", re.I | re.S)
_SPAN_REASONS = {
    "exhausted": "The AI agent used up the actions or time it was given for this part before finishing it.",
    "refused_too_often": "The AI agent kept trying things this part doesn’t allow, so it was stopped.",
    "answer_invalid": "The AI agent never gave an answer in the form this part asks for.",
    "unconfirmed": "The page only shows new words after what the AI agent did, so it can’t be told whether it worked. Check the app before running this again.",
    "page_closed": "The page closed while the AI agent was working on this part.",
}

_NOT_SET = re.compile(r'("[^\n]*?" could not be set to "[^\n]*?so the run stopped before the form was sent\.)')
# A choice the page's own list does not show now, with the closest one when there is one (MD-48).
_CHOICE_GONE = re.compile(r'The list does not show exactly one choice called "(.+?)"\.(?: The closest is "(.+?)"\.)?')
_SMALL_WINDOW = re.compile(r"recorded at \d+\s*[x×]\s*\d+; this browser is \d+\s*[x×]\s*\d+", re.I)
_GENERIC = "Something went wrong at this step."


def _after_failed_prefix(text: str) -> str:
    """The sentence after "Step N (type) failed: ", cut before a technical bracket."""
    m = re.search(r"\bfailed:\s*(.+?)(?:\s*\(|\n|$)", text)
    if not m:
        return ""
    said = m.group(1).strip()
    return said if len(said) <= 300 else said[:300].rsplit(" ", 1)[0].rstrip(" ,;:") + "…"   # cut at a word, never mid-word (UX-04)


def _which_ones(candidates: list[str] | None) -> str:
    """The names a tie was between, so the person knows what to look at. Chat cannot re-point a step: Human Edit does."""
    names = [n.strip() for n in (candidates or []) if n and n.strip()][:3]
    if len(names) < 2:
        return ""
    return " It matched " + ", ".join(f"“{n}”" for n in names) + ". Open this step in Human Edit to pick the right one."


def summarize(message: str, failure_kind: str | None = None, candidates: list[str] | None = None) -> str:
    """One plain sentence. Never returns the raw text; unmatched errors get a generic line."""
    text = message or ""
    span = _SPAN_ENDED.search(text)
    if span:
        first = (span.group(2).strip().splitlines() or [""])[0]
        why = re.sub(r"^The agent gave up:?\s*", "", first).strip().rstrip(".")[:200]
        gave_up = "The AI agent gave up on this part" + (f": {why}." if why else ".")
        sentence = gave_up if span.group(1).lower() == "gave_up" else _SPAN_REASONS.get(span.group(1).lower(), "The AI agent couldn’t finish this part.")
    elif "Stopped at the question, as you chose" in text:   # not a popup nobody knew about (T-BUG-13)
        sentence = "You chose none of these, or to stop, so nothing more was done."
    elif "Stopped at the popup, as you chose" in text:
        sentence = "You chose to stop at the popup, so nothing more was done."
    elif not_set := _NOT_SET.search(text):   # a pre-filled dropdown's own sentence: it names the dropdown and the value
        sentence = not_set.group(1)
    elif gone := _CHOICE_GONE.search(text):
        closest = f" The closest is “{gone.group(2)}”." if gone.group(2) else ""
        sentence = f"The list does not show exactly one “{gone.group(1)}”.{closest} Record this step again, or pick another choice."
    elif failure_kind == "not_found" and (asked := re.search(r'\[nothing matched "(.+?)"\]', text)):   # T-UX-26
        sentence = f"Nothing on the page matched “{asked.group(1)}”. Check the spelling, then run it again."
    elif _DOWNLOAD.search(text):
        sentence = next((s for p, s in _DOWNLOAD_REASONS if p.search(text)), _DOWNLOAD_OTHER)
    elif _EMPTY_VALUE.search(text):
        sentence = _EMPTY_VALUE_SENTENCE
    elif failure_kind in (None, "", "bad_input") and _bad_value(text):   # a scheduled run keeps no kind, only the words (BUG-28)
        sentence = _bad_value(text)
    elif failure_kind in _KIND_FIRST:
        sentence = _BY_KIND[failure_kind]
    elif (failure_kind or "").startswith("fault:"):
        # The app's own refusal. The runtime wrote a plain sentence for it ("This step didn't finish: ..."): keep it.
        sentence = _after_failed_prefix(text) or "The app reported a problem, so the test stopped."
        if failure_kind in ("fault:duplicate", "fault:validation"):   # the value is wrong, not the steps
            if not re.search(r"[.!?…][\"”]?$", sentence):
                sentence += "."
            sentence += " Change that value on the test card and test again."
    else:
        for pattern, sentence in _PATTERNS:  # noqa: B007 — `sentence` is read after the loop breaks
            if pattern.search(text):
                break
        else:
            sentence = _BY_KIND.get(failure_kind or "", _GENERIC)
    if failure_kind == "ambiguous" or re.search(r"Ambiguous element resolution", text, re.I):
        sentence += _which_ones(candidates)
    if _SMALL_WINDOW.search(text):
        sentence += " The test window is smaller than when you recorded, so some buttons may be hidden."
    return sentence
