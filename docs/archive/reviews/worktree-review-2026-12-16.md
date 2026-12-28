# Worktree review — 2026-12-16

Scope: every uncommitted change on `main` (107 files, about 2,500 lines added and 400 removed), plus 16 new files.
Load assumed: one person, one computer, one run at a time (the product rule). Nothing here was changed; this is a report.

## What this change does

It is a batch of fixes from the EZ test campaign (EZ-04 to EZ-62). They cover the recorder, the compiler, the questions, the runtime and the Studio screens.

- **Recorder:** it records typing only in a box the person touched. It keeps long option labels whole and keeps "capture a list" as a list.
- **Compiler:** it treats striped list rows as one list. It turns an Enter that picks a suggestion into "pick the option". It lets a person put back a step the build left out.
- **Runtime:**
  - It presses a "Got it" on plain tour windows.
  - It clicks through a drop-down's own covering layer.
  - It waits briefly for the page before a step that cannot be undone.
  - It reads the person's typed proof words off the whole page.
  - It refuses a same-place element that has other words.
- **Studio:** it stops a chat request from running twice. It names the app that needs a sign-in. It handles a first run before the browser pane has a size.

## Test results (run during this review)

| Suite | Result |
|---|---|
| Python (`conxa-cloud`, `pytest -n auto tests`) | 4813 passed, 1 skipped |
| Runtime (`runtime`, `npm test`) | 1745 passed, 0 failed |
| Studio (`browser_panel.test.js`, `runQueue.test.mjs`) | 60 passed, 0 failed |

## Must fix

### 1. A step that cannot be undone can end up with no required check (`conxa-builder/python/conxa_compile/compiler/build.py:L810-816`)

- **What this is:** `_build_assertions` writes the checks that prove a step worked. One flag, `required_assigned`, records "a required check already exists". When it is still false at the end, a step that cannot be undone gets a required "something changed" check (`state_changed`, around L880). That check is the safety net.
- **Problem:** The new code makes the "address changed" check optional unless the recorded effect was `""` or `"navigation"` (EZ-38). But the next line still sets `required_assigned = True`. A consequential click (such as "Submit") waits for an address change, but its effect was recorded as something else, such as `dialog_closed` or `value_set`. Its only address check is now optional. The flag also blocks the promoted required element (L855) and the `state_changed` safety net (L880). The step keeps zero required checks, so a click that did nothing passes verification.
- **Fix:** Set the flag only when the check really is required:
  ```python
  req = not required_assigned and classified_effect in ("", "navigation")
  assertions.append(Assertion(type="url_changed", target=before_url, timeout_ms=wf_timeout, required=req))
  required_assigned = required_assigned or req
  ```
  Add one test: a consequential click with wait type `url_change` and effect `dialog_closed` must still get one required check.
- **If we skip it:** A "Submit" or "Send" that misses could be reported as done. That breaks the rule "a step is proven only by a witness that would have answered differently had the action done nothing".

## Should fix

### 2. The new "element has other words" check may stop runs that follow a searched row (`runtime/app/resolution.js:L366-392`)

- **What this is:** `recordedName` now gives `nameDoubt` a name even for an element whose fingerprint has none. It uses the text in its `text="…"` signal, or its own short visible text (EZ-62). When the live element's words differ, a watched run asks the person and any other run stops.
- **Problem:** `_follow_searched_row` (`build.py`, owner rule 2026-12-11) makes a click inside a result row follow the row of the item searched for. It rewrites only the row binding, not the clicked element's fingerprint. Take a click on the item's title that is a plain `span` or `div`, not a link. With "Dune" recorded and "Foundation" searched, the live title reads "Foundation". `nameDoubt` now sees "Dune" against "Foundation" and stops the run. Before this change a span had no name and the click went through. (A title that is a link already had this problem before the change. This change widens it to spans and divs.)
- **Fix:** In `nameDoubt`, skip the doubt when the step's row follows an input. For example, return `null` early when `String(asObject(step.entity_binding).identifier || "").includes("{{")`. Add one test.
- **If we skip it:** "Search for X, open X's row" workflows may stop on every run where X differs from the recording. Not reproduced on a real site.

### 3. "Enter picks the suggestion" can catch a plain in-page search box (`conxa-builder/python/conxa_compile/compiler/build.py:L2206-2217`)

- **What this is:** `_enter_picks_suggestion` decides when an Enter after typing was really a pick from a suggestion list. At run time, such an Enter is replaced by "click the one `[role=option]` that holds the typed words" (`handlers.js:L886-893`).
- **Problem:** The test is only "same box, role `combobox`, the address stayed the same". Many search and filter boxes have role `combobox`, and some filter a table in place without changing the address. Nothing checks that the recording saw a list of options. Such a box with no option list gets its Enter replaced, finds no option, and fails on every run.
- **Fix:** Also require evidence that an option list was open when Enter was pressed. The recorder already writes `suggestion_of` for clicked suggestions. A similar flag, or an `aria-expanded="true"` read at keydown, would do. Without such evidence, keep the plain Enter.
- **If we skip it:** Some filter workflows fail on every run after a rebuild.

### 4. The "plain tip window" detector does not count link-buttons (`runtime/app/page_scripts.js:L1442`, `infoDialogProbe`)

- **What this is:** `dismissInfoDialog` (EZ-44) presses the way out of a window that has no choice in it. Its own rule says that any other button leaves the window to a person.
- **Problem:** The probe counts only `button`, `[role=button]` and `input[type=button|submit]`. Many sites draw actions as links (`<a class="btn">Upgrade now</a>`). Take a window with `<a class="btn">Renew plan</a>` and `<button>Maybe later</button>`. It is read as a tip with one button, and "Maybe later" is pressed for the person.
- **Fix:** Add `a[href]` to the button query in `infoDialogProbe`. Any extra action then fails `pickInfoDismiss`, and the window is left to a person, as intended.
- **If we skip it:** A real offer or reminder is closed without asking. The harm is usually small, but it is the kind of choice the product says it never makes on anyone's behalf.

### 5. A popup step judged "unsure" now counts as "can be undone" — an invariant change with no owner note (`conxa-builder/python/conxa_compile/compiler/action_semantics.py:L133-139`)

- **What this is:** `judged_irreversible` follows the CLAUDE.md rule "unsure counts as cannot be undone".
- **Problem:** For `outcome_fork` steps, an unsure or missing judgement now returns "can be undone" (EZ-42). The reason given is sound: each option carries its own flag. But this change departs from a key invariant, and neither CLAUDE.md nor TRD.md records an owner decision for it, unlike the other "can be undone" exceptions.
- **Fix:** Get the owner's yes. Then add a line under **Compile** in CLAUDE.md and in TRD.md. Also confirm that "Auto approve" (`computer_runtime._step_facts`) still asks first when any option of a fork cannot be undone.
- **If we skip it:** The next person to read the rules sees a contradiction and may "fix" it back.

## Nice to have

### 6. A list name that starts with a year loses the year (`conxa-builder/python/conxa_compile/compiler/build.py:L3090-3094`, `_list_label`)

- **What this is:** It drops a leading count such as "370k results" and keeps "results" (EZ-56).
- **Problem:** Any leading number is dropped, so "2024 filings" becomes "filings" and "10 largest clients" becomes "largest clients".
- **Fix:** Strip the number only when it looks like a count: it has `k`/`m`/`+`, or a thousands comma, or the word after it is "results", "items" or "rows". Or skip 4-digit years: `(?!(?:19|20)\d\d\b)`.
- **If we skip it:** Some list names read slightly wrong in questions and results.

### 7. Small tidy-ups

- `build.py:L3012`: `target =ev.get(...)` is missing a space.
- `FIX.md`: the entry "A box the page fills in by itself is no longer recorded as your typing — 2026-12-16" has no closing `**`, so the bold runs into the text below it.

## Checked and fine

- **Chat double-run fix:** `ChatPage.tsx` and `runQueue.ts` claim a request before reading files. `RunReply.tsx` refuses a press while the request is being claimed. `chatRun.ts` now writes the summary before `finishRun`, inside a `finally`.
- **Sign-in hold:** `groups.py` `_hold_sign_in` and `session.py` `free_recorder` handle nesting and the final pop correctly. `_recorder_registry.pop` is safe on a missing id. The "view" mode's seed copy of the saved sign-in is deleted after start (`groups.py:L480`).
- **Click through the control's own layer:** `force: true` in `handlers.js` `clickWithWitness` is used only when `coveredByOwnControl` approved. The click witness then accepts only that exact covering element.
- **Unclickable candidates:** Dropping elements with `pointer-events: none` in `resolveStep` does not turn "wait for the button to be ready" into "not found". The caller loop (`locators.js:L72`) owns the wait and retries.
- **Wait before an irreversible step:** `waitForPageToAnswer` stops after 10 s, counts only same-host requests from the last 15 s, and stops on cancel. The in-flight map is held per page in a `WeakMap`.
- **Escape guard:** Escape is no longer pressed over a dialog that holds typed, unsaved text. This covers the cascade ladder and the agent dismiss.
- **Typed proof words:** These are read before and after the step, so words already on the page answer "can't tell", never "yes".
- **Proof at answer time:** `proof_still_missing` matches `irreversible_without_proof` / `has_real_proof(strict=True)`, so a tick-only answer is refused once and not asked again at Approve.

## Verdict

**Verdict:** fix 1 first. Then 2 and 3 before the next real-site test round. 5 needs one owner sentence.

**Not checked:**

- None of the runtime changes were run on a real site.
- I did not read the cloud test diffs or the doc diffs (`TRD.md`, `UI-UX-Brief.md`) line by line.
- `docs/Conxa Investor Pitch v3.pptx` is deleted and `docs/business/Conxa Pitch Deck.pptx` is new. Confirm the delete is on purpose before committing.
