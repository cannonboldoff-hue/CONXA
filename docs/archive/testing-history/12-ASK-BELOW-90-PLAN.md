# Ask below 90%: plan (2026-12-06)

Input: owner decision 2026-12-06 (below). Context: `CLAUDE.md` Key invariants (Popups, Runtime), `docs/archive/design/Positioning-Local-First.md` §7 and §12, `TODO.md` LF-6 and BUILD-127, [`11-LOCAL-FIRST-DEV-FIX-PLAN-R2.md`](11-LOCAL-FIRST-DEV-FIX-PLAN-R2.md) (R2-B1 and R2-B2 are built: `resolver.js` number rules, `choice.js` signs).
Status: investigation only. No product code was changed. Line numbers are at `1747bb65` (branch `local-first`).

**Owner decision (2026-12-06).** When what was recorded and what the run sees differ (an option in a list, or an element to click), code scores the candidates. A score of 0.90 or higher may act. Below 0.90 the run asks the person (watched run) or stops and alerts (unwatched: scheduled, triggered, loop, dry run). It never picks on its own guess. The person's answer is saved per workflow and used next time. The existing safeguards stay on top of the score: the 0.15 margin over the runner-up; codes, numbers and signs match exactly; stricter before a step that cannot be undone (never asks after the fact, never guesses: it stops). A score alone is not safe ("QR" and "QA" are 50% alike).

How to use this plan: same rules as plan 11. Do the batches in order, write the regression tests first and watch them fail, run `cd runtime && npm test` and `cd conxa-cloud && pytest -q tests` after each batch, add a `FIX.md` entry per batch. **[owner]** marks a choice the owner should confirm; the plan is written for the recommended answer.

---

## 0. What exists today (findings)

**Options** (`runtime/app/choice.js`, pure).
- `matchOption` (`choice.js:103-149`) is a ladder: rung 1 exact label/value, rung 2 normalised equality (case, spaces, punctuation; signs are words of their own since R2-B2), then, only when not `strict`, rung 3 unique prefix, rung 4 every asked word is a whole word of the option, rung 5 one spelling slip in values of 8+ letters without digits. Every near rung also needs `_codesAgree` (numbers and signs carried whole) and `!_addsNegation`. A rung with 2+ hits stops the ladder (`AMBIGUOUS`). There is **no numeric score**.
- `tiedLabels` (`choice.js:91-97`) returns 2–3 distinct, non-empty labels of a tie, else null.
- `handlers.js:181-205` `_resolveChoiceOption`: a saved pick (`step._saved_pick`) is used **before** what was asked, even when what was asked now matches exactly (bug against "a better exact match wins"); a near hit acts with the note `You asked for "QR". I picked "QR Recent" (closest match).` (`nearPickNote`, `choice.js:178-182`); a miss throws `badInput` plus `tiedLabels` for a 2–3 tie.
- Checkbox groups (`handlers.js:665-685`, `matchOptions`) take near picks with notes; a tie there is never asked.
- `fork.js:168` matches popup buttons with `strict: true` (exact rungs only): unaffected by this plan.
- The options are the **recorded** set (`handler_hints.choice.options`); only the ARIA listbox reads live option texts, and only for the exact label (`handlers.js:168-176, 636`).

**Asking on an option tie** (`run.js:2290-2316` `askWhichOption`). Guard: `!ctx.answerPopups || ctx.dryRun || state.loopDepth > 0 || state.forkDepth > 0 || step._strict_pick === true` → no ask. Otherwise it throws a fork pause with `info.pickTie`, choices = the tied labels + `Stop the run` (`fork.STOP_CHOICE`, `"__stop__"`). Called from `run.js:1529`. `_strict_pick` is set for every step by `markPick` (`run.js:1000-1004`): true when this step or a later one at any enclosing level is `destructive`.

**Answer and memory.** `fork_pause.js:81-117` builds `_meta["conxa/fork"]` with `requires_human: true`. `server.js:1686-1693` on resume: for `pickTie` saves the answer with `pick_memory.remember(dataDir, workspace, slug, source_step_key || index, info.asked, choice)` and binds `__pick_choice_<i>`; `run.js:1031-1045` turns it into `step._pick_answer`, or recalls a saved pick into `step._saved_pick` (choice steps only). `pick_memory.js` keys `stepKey|normLabel(asked)` → label, max 200 per workflow, file `<data>/picks/<ws>/<slug>.json`, loaded per run at `server.js:2204`. `pick_memory.forget` exists but nothing calls it.

**Elements.**
- `resolver.js:167-223` `scoreCandidate` is the one 0–1 score: weighted agreement over test id 0.30, role 0.20, name 0.25, text 0.15, anchors 0.10, section 0.15, element id 0.20, field name 0.15, input type 0.05, label 0.10, each charged only when both sides carry it. Name and text use `textCredit` (`resolver.js:126-136`): 1 for the same words (after a keyboard-shortcut tail and an echoed count are dropped), `CONTAINED_CREDIT` 0.4 for contained-in (never cutting a number), else 0.
- `resolve()` (`resolver.js:258-335`): single candidate acts at score ≥ 0.5 (`DEFAULT_CONFIDENCE_THRESHOLD`), or any score for a unique test id / DOM id that does not contradict (`trustedContract`); several candidates need margin ≥ 0.15 (`DEFAULT_UNIQUE_MARGIN`) and score ≥ 0.5, or one stable-hash match; all under 0.5 is a miss (R2-B1); otherwise `ambiguous` with the top 3 names.
- **Where an element different from the recorded one is acted on today, with no question:**
  1. Primary path, single candidate with a different name. Roles match names as substrings (`resolve_adapter.js:25-29`), so `role=button[name="Save"]` finds "Save changes" (name 0.4 credit) and acts at ≥ 0.5. Also the LFB-032 shape that R2-B1 did not close: a fingerprint "Pick item 27" with a number-less role signal and one live "Pick item 3" scores about 0.56 and is clicked (name and text 0, role/anchor/section/type agree).
  2. `cascade.js:149-176` `recoverWithA11y` (search by the recorded name, substring) for non-destructive steps.
  3. `cascade.js:218-235` `recoverByLandmarks` (EXEC-28 rename heal): every element of the recorded kind, name removed from the fingerprint (`resolution.js:331-342`), must keep a word of the old name (`slightRename`, `resolver.js:244-254`) and clear 0.5 / 0.15. The score here excludes the name, so a rename often scores 1.0.
  4. `cascade.js:116-141` `recoverWithSelector` (transient, re-hover, dialog scope) re-tries `step.selector` in string mode (`locators.js:126-160`): a single match is acted on with **no name check**. Usually the primary path saw the same element first; see Risks R6.
- Destructive steps: a11y and landmark stages are skipped (`cascade.js:448-459, 499`), never parked for the agent (`run.js:1693`). The primary path still acts on a different-named single candidate (case 1) even on a destructive step.
- Evidence check (all `recovery.log` / `R-*.txt` under `docs/testing/evidence/`): 411 primary `resolve … found` events; 394 scored ≥ 0.90. Of the 17 below: 13 have the recorded name exactly (`lf-row` "Open" 0.88 on a moved row, `lf-report reid` "Show report" 0.56 with its test id gone, `#checkout-btn`-style contract matches), 2 are the LFB-032 wrong click (0.6). So **a raw score gate on every resolve would ask on clean runs**; a gate on "the name differs" does not.

**Watched or not.** `server.js:2219`: `answerPopups = (args.answer_popups === true || agent recovery on) && trigger !== "scheduled"`. Trigger is only `scheduled` or `chat` (`server.js:1091`); there is no other "triggered" run today. `computer_runtime.run_workflow` (`conxa-builder/python/conxa_compile/computer_runtime.py:258-277`) sends `watch` and `answer_popups` = `attended` (default True) and `_trigger: "scheduled"` when not attended. Callers: My workflows run (`handlers/my_workflows.py:68`, watched, correct), scheduled lists (`scheduled_list.py:84`, `attended=False`, correct), **interactive list rows** (`my_workflows.py:370`, watched: a question parks the page and the list stops, `run_list.py:330-338`), **nightly scoreboard** (`scoreboard.py:145`, watched by default: wrong, nobody is there). Studio test: `answer_popups` only with "let AI answer" or a person card (`handlers/workflows.py:1288-1291`); a `requires_human` question goes to the person card or stops, never to the model (`workflows.py:471-487`).

**How the person sees it.** `run_workflow` returns `ask: {step_index, title, message, choices}`; `MyWorkflowsPage.tsx:226-248` `RunQuestion` shows title, message (pre-wrap) and one button per choice; the click resumes with `{step_index, choice}`. The engine holds the page 15 minutes (`_ASK_WAIT_MS`, `computer_runtime.py:297`). History shows "Waiting for your answer: <title>".

---

## 1. The score

One constant, in one place: `choice.js` (it has no imports, so `resolution.js` and `handlers.js` can read it without a require cycle; `resolver.js` → `fork.js` → `choice.js` already exists):

```js
// Owner 2026-12-06: a candidate that differs from what was recorded acts only at this score or higher; below it a
// person chooses (watched run) or the run stops. The margin, exact numbers/signs and the irreversible rule stay on top.
const ACT_AT_SCORE = 0.90;
```

**Options.** The ladder stays the gate; the score only says how sure its winner is. No new matcher.
- Rungs 1–2 (same words): **1.0**.
- Rung 3 or 4 (the asked words are contained in the option): **shorter / longer** of the two normalised strings in characters. "QR" → "QR Recent" = 2/9 = 0.22; "Mumbai" → "Mumbai City" = 0.55; "Ltd Pvt" → "Pvt Ltd" = 1.0 (same words, reordered).
- Rung 5 (one slip): **1 − 1/longer length**. "Maharastra" → "Maharashtra" = 0.91 (acts, with the "closest match" note); "Recieved" → "Received" = 0.875 (asks).
- Read from the label, or the value when the hit was on the value (same `read(o)` the ladder used).
- Consequence: almost every near match now asks. Only reorders and one slip in a long word still act.

**Elements.** Only when **the names differ** is the element "different from what was recorded":
- recorded name = `fingerprintName(recordedFp)` (`accessible_name.js`), where `recordedFp` = `bundleFingerprint(...)` **before** `landmarkFingerprint` strips the name (`resolution.js:393-394`); live name = `node.name || node.text` (the same expression `scoreCandidate` uses).
- the same name = `textCredit(recorded, live) === 1` (case, spaces, a shortcut tail, an echoed count); exported from `resolver.js` as `sameName(a, b)`.
- **No doubt** when either side has no name (absence is not disagreement, as in `scoreCandidate`'s `nameFromCaptionOnly` and the nameless-icon landmark rule), or when the names are the same. Every resolve with the recorded name, whatever its score (the 0.88 / 0.56 cases above), is unchanged.
- When the names differ: score = `scoreCandidate(node, recordedFp, true)`, the existing function with the name included. Name + text carry 0.40 of the weight and a contained name keeps 40% of it, so the best possible score with a different name is about 0.76. **In practice every element with a changed name asks or stops.** The gate is still written as `score >= ACT_AT_SCORE && step._strict_pick !== true` so the rule is the owner's, not a side effect.

---

## 2. What asks, what stops, what is unchanged

"Ask" = a run a person started and is watching (`ctx.answerPopups && !ctx.scheduled`), outside a loop (`state.loopDepth > 0`), a fork option body (`state.forkDepth > 0`) and a dry run, the step itself is not `destructive`, the step has not possibly acted already, and this step has not been answered once in this run. Otherwise "stop": the step fails with a plain sentence, nothing is clicked, a scheduled run alerts as today (`desktop_notify.js`, email).

| Situation | Today | After | Watched | Unwatched / loop / dry run / scheduled / list row |
|---|---|---|---|---|
| Option: exact or same words (rung 1–2) | acts | acts, unchanged | acts | acts |
| Option: near match scoring ≥ 0.90 ("Maharastra") | acts + note | acts + note, unchanged | acts | acts |
| Option: near match < 0.90 ("QR" → "QR Recent") | acts + note | **asks / stops** | asks: closest + "None of these" | stops: `"QR" is not in the list. The closest is "QR Recent".` |
| Option: tie of 2–3 at one rung | asks / stops | ranked by score, otherwise unchanged | asks | stops |
| Option: tie of 4+, or no match ("27" in `2, 20`; "QR" in `QA, QB`) | stops, names every option | unchanged (OD-5) | stops | stops |
| Option: numbers/signs differ ("<10" vs ">10") | no candidate (R2-B2) | unchanged: never a candidate | stops | stops |
| Checkbox group, a near pick < 0.90 | acts + note | **stops** (one question per box is not built) | stops | stops |
| Option pick while an irreversible step lies ahead (`_strict_pick`) | exact only; a tie stops | exact only; a near match or tie **asks** (OD-1) | asks | stops |
| Saved pick still offered, asked value not offered exactly | used + note | unchanged | acts | acts |
| Saved pick, but the asked value is now offered exactly | saved pick wins (bug) | **the exact one wins**, no note | acts | acts |
| Saved pick no longer offered | asks again | unchanged; the new answer replaces it | asks | stops |
| Element: recorded name found (any score) | acts | unchanged | acts | acts |
| Element: single candidate, different name (substring "Save changes", or "Pick item 3" for "Pick item 27") | **acts** at ≥ 0.5 | **asks / stops** | asks | stops |
| Element: rename heal (landmark stage) or a11y re-find with a different name | acts | **asks / stops** (OD-2) | asks | stops |
| Element: tie of 2–3 with different names (B3) | stops (`ambiguous`) | asks / stops | asks | stops |
| Element: twins with the same name ("Edit", "Edit") | stops | unchanged (words cannot tell them apart) | stops | stops |
| Element: nothing passes the gates (20 "Pick item N", no 27) | stops "not on the page" | unchanged | stops | stops |
| Element with a different name **on a step that cannot be undone** | primary path **acts** | **stops**, never asks | stops | stops |
| Element different, but the step may already have acted (`mayHaveActed`, `verifyFail`, `guard.acted`) | — | stops (never asks after the fact) | stops | stops |
| Element saved answer matches the live name, recorded name gone | — | acts + note "as you chose last time" | acts | acts |
| Typed-then-picked suggestion (`entity_binding.self_target`), click rebound to a typed value, templated click | exact-containment rules | unchanged (OD-4) | — | — |
| Popup button matching (`fork.js`, strict) | exact only | unchanged | — | — |
| Presence probes (`if_present`, `wait_for_one_of`, `handlers.js:81-92`) of a renamed element | present | reads as absent (fails closed) | — | — |

---

## 3. The question, the answer, the memory

**Option question** (`info.text` becomes `ask.message`; buttons are `info.choices`):
- Title: `Which one did you mean?`
- Near: `Step 4 (Pick the report type): you asked for "QR". The list has no "QR". Closest first:` Buttons: `QR Recent`, `None of these, stop the run`.
- Tie: `…you asked for "QR". More than one fits. Closest first:` Buttons ranked by score: `QR Old`, `QR Recent`, `None of these, stop the run`.
- Footer line in the message: `Your answer is kept for this workflow and used next time.`

**Element question:**
- Title: `Is this the right one?`
- `Step 6 (Save the client) uses "Save". The page no longer shows "Save". What it shows now, closest first:` Buttons: `Save changes`, `None of these, stop the run`.
- Scores are not shown (they are in `recovery.log` for the details view); the run window is open, so the person can look at the page.

**"None of these"** is `fork.STOP_CHOICE`: the run stops with `Stopped at the question, as you chose.` (existing `run.js:1035-1039`), nothing is saved.

**Answer path.** Same pause and resume as today's tie (`forkPause` → `server.js` park → `review_results` → resume at the step). Options bind `__pick_choice_<i>` (unchanged); elements bind `__element_choice_<i>` → `step._element_answer`. The step runs again: an option with exactly that label; an element whose live name is the answer (single winner: the same element; tie: `resolve`'s `chosenName`, below). If the answer no longer resolves, the run stops; it never asks twice at one step.

**Memory.** `pick_memory.remember` on resume, only for a person's click (`requires_human: true`; Studio's model never answers these, `workflows.py:485-487`), never for "None of these".
- Option key: `<step_key>|norm(asked)` → label (unchanged).
- Element key: `<step_key>@element|norm(recorded name)` → live name. `@element` keeps the two apart on a select step.
- Next run, options: exact asked match first; else the saved label if it is still an option; result note `You asked for "QR". I picked "QR Recent", as you chose last time.` (unchanged text).
- Next run, elements: the recorded name found → used, the saved one ignored (a better exact match wins). Otherwise the winner whose live name is the saved name acts (single winner or `chosenName` on a tie), note `Step 6: "Save" is now "Save changes", as you chose last time.` Otherwise ask again; the new answer replaces the old.
- Saved answers apply in loops, scheduled runs and before irreversible steps: they are the person's own earlier choice, said in every result.

---

## 4. Code changes

### Batch A0 — who counts as watching (do first: B1/B2 make questions more common)

1. `conxa-builder/python/conxa_compile/computer_runtime.py:258-267`: add `ask: bool = True` to `run_workflow`; `"answer_popups": attended and ask`. Docstring: `ask=False` is a person's run that must not stop to ask (a list row); it still opens windows and sign-in.
2. `conxa-builder/python/handlers/my_workflows.py:370`: `cr.run_workflow(call, workspace_id, skill, values, ask=False)`. A list is a loop over rows (owner: loops do not ask); no page is left parked for 15 minutes while the list says "stopped".
3. `conxa-builder/python/conxa_compile/run_list.py:330-338`: treat `result.get("kind") in ("ambiguous", "element_changed")` like `"ask" in result` (row failed, list stops): `Stopped at row N: it needs your choice. Run that row by itself, then continue.`
4. `conxa-builder/python/conxa_compile/scoreboard.py:145`: `attended=False` (nightly, nobody watching; a question must count as a stop, not park).
Tests (`conxa-cloud/tests/`): `test_computer_runtime.py` (`ask=False` sends `watch: True`, `answer_popups: False`, no `_trigger`); `test_run_list.py` (kind `ambiguous` and `element_changed` stop the list, the row is not run again); scoreboard sends `answer_popups: False`.

### Batch B1 — options

1. `runtime/app/choice.js`
   - After `_MIN_SPELLING_LENGTH` (`:87`): `ACT_AT_SCORE` (above) and
     ```js
     // How much of the option the person wrote: the same words 1; a near match the shorter/longer share; a slip all but one letter.
     function _nearScore(asked, text, slip) {
       const long = Math.max(asked.length, text.length);
       return !long ? 0 : slip ? 1 - 1 / long : Math.min(asked.length, text.length) / long;
     }
     ```
   - `matchOption` (`:103`): add `minScore = 0` to the options. In the near loop (`:140-146`) iterate `near.entries()`; on a single hit, `if (minScore && _nearScore(normRaw, read(hit), rung === 2) < minScore) return null;` (stop the ladder: the winner is not sure enough, a looser rung must not answer instead).
   - Export `nearScore(userValue, option)`: 1 for rungs 1–2, else the best `_nearScore` over the label (and the value when `_labelKeepsNumbers`), slip computed with `_oneSlip`. Used for ranking and tests.
   - `tiedLabels` (`:91-97`): sort the tie by `nearScore` descending before returning (stable for equal scores).
   - `matchOptions` (`:159`) passes `how` through unchanged (it now carries `minScore`).
   - Exports (`:212`): add `ACT_AT_SCORE`, `nearScore`.
2. `runtime/app/handlers.js:181-205` `_resolveChoiceOption`:
   ```js
   const strict = step._strict_pick === true;
   const asked = interpolate(step.value || "", inputs);
   // What was asked, if the list offers it exactly, beats an answer saved on an earlier run.
   const exactAsked = matchOption(asked, choice.options, { strict: true });
   const remembered = !exactAsked && step._pick_answer == null && step._saved_pick
     && (choice.options || []).some((o) => o && o.label === step._saved_pick) ? step._saved_pick : null;
   const userValue = step._pick_answer != null ? step._pick_answer : (remembered || asked);
   const option = matchOption(userValue, choice.options, { strict, minScore: ACT_AT_SCORE });
   ```
   Note logic unchanged. On `!option`: `const near = matchOption(userValue, choice.options);` (non-strict, no minimum: only to name it); `const labels = near && String(near.label || "").trim() ? [near.label] : tiedLabels(userValue, choice.options);` (non-strict: whether to ask is `run.js`'s decision). Message: near → `"${userValue}" is not in the list. The closest is "${near.label}".`; tie → as today; else as today. Throw `{ badInput: true, ...(labels ? { tiedLabels: labels, pickAsked: String(userValue), pickNear: !!near } : {}) }`. Export `_resolveChoiceOption` (`:1465-1474`) for tests only.
3. `runtime/app/handlers.js:675`: `const how = { strict: step._strict_pick === true, minScore: ACT_AT_SCORE };` (a box picked below 0.90 fails the group: "not a valid subset of …", today's message).
4. `runtime/app/run.js`
   - New, next to `markPick` (`:1000`), the one predicate both questions use:
     ```js
     // Ask if watched, stop if not (owner 2026-12-05, ASK-BELOW-90 2026-12-06): only a run a person is watching, outside
     // loops, option bodies and dry runs, never at a step that cannot be undone, and once per step.
     function mayAskPerson(ctx, state, step) {
       return !!ctx.answerPopups && !ctx.scheduled && !ctx.dryRun && !(state.loopDepth > 0 || state.forkDepth > 0)
         && step.destructive !== true && step._pick_answer == null && step._element_answer == null;
     }
     ```
     OD-1 answer (a) instead: add `&& step._strict_pick !== true`.
   - `askWhichOption` (`:2293-2316`): guard `if (!mayAskPerson(ctx, state, step)) return;`; `title: "Which one did you mean?"`; `text` per §3 (near vs tie, `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""}: …`); choice label for stop `None of these, stop the run`; tracker `src: err.pickNear ? "near" : "tie"`; recovery event `reason: err.pickNear ? "pick_near" : "pick_tied"`.
   - Export `mayAskPerson` (`:3088-3092`).
5. `runtime/app/fork_pause.js:82-85`: header for `info.pickTie` with `pickNear`: `the list has no exact match for what was asked`. (`_meta` shape unchanged, so `computer_runtime.py`, `workflows.py::_extract_fork_pause` and `MyWorkflowsPage.tsx` need no change.)

Tests (new `runtime/test/unit/test_ask_below_90.js`; edit `test_choice_near_match.js`):
- `nearScore`: "male"/"Male" 1; "QR"/"QR Recent" ≈ 0.22; "Ltd Pvt"/"Pvt Ltd" 1; "Maharastra"/"Maharashtra" ≥ 0.90; "Recieved"/"Received" < 0.90.
- `matchOption(v, opts, { minScore: 0.9 })`: "QR" in `QR Recent, Annual` → null and **not** "Annual" (the ladder stops); "Maharastra" → Maharashtra.
- `_resolveChoiceOption`: "QR" throws `badInput`, `tiedLabels ["QR Recent"]`, `pickNear`; tie "QR" in `QR Recent, QR Old, Annual` → labels `["QR Old", "QR Recent"]`; saved "QR Recent" with options `QR, QR Recent` and asked "QR" → picks "QR" with no note; saved label not offered → asks with the near candidate; strict + near → throws with the near label (no act).
- `mayAskPerson` / `askWhichOption`: watched asks; `answerPopups: false`, `scheduled`, `dryRun`, `loopDepth 1`, `forkDepth 1`, `destructive: true`, `_pick_answer` set → no ask; `_strict_pick: true` (not destructive) → asks under OD-1 (b). Replace the `_strict_pick` line of the test at `test_choice_near_match.js:92`.
- Checkbox group: `"annual, Summary"` with `Annual Report, Summary` → fails (was a note).
Near-miss (must keep passing): every case in `test_choice.js`, `test_choice_near_match.js` "near-miss: values that are the same still pick", R2-B2 sign cases, `test_pick_memory.js`, all `test_fork*.js` (fork uses strict), `"Next"` → `"Next →"` strict.

### Batch B2 — elements with a changed name (single winner)

1. `runtime/app/resolver.js`: export `sameName = (a, b) => textCredit(a, b) === 1;` (`:339`). No gate value changes.
2. `runtime/app/resolution.js:392-426` `resolveStep`:
   - keep `const recordedFp = bundleFingerprint(bundle, interpolate, inputs);` and derive `fp` from it (landmark strips a copy).
   - after `if (result && result.node && result.node._loc) {` (`:423`), before returning:
     ```js
     const doubt = nameDoubt(step, recordedFp, result.node);
     if (doubt) {
       step._doubt = doubt; // a recovery stage acts on a copy of the step: cascade.js hands this back
       throw Object.assign(new Error(`"${doubt.recorded}" is not on the page; the closest is "${doubt.candidates[0].name}"`),
         { elementDoubt: true, doubt });
     }
     ```
   - new helper beside `landmarkFingerprint`:
     ```js
     // Owner 2026-12-06: an element whose name differs from the recording acts only at ACT_AT_SCORE; below it a person
     // chooses. The same name (any score), or no name on either side, is not a difference.
     function nameDoubt(step, recordedFp, node) {
       const recorded = fingerprintName(recordedFp);
       const live = String(node.name || node.text || "").trim();
       if (!recorded || !live || sameName(recorded, live)) return null;
       const chosen = step._element_answer || step._saved_element;
       if (chosen && sameName(chosen, live)) {
         if (!step._element_answer) step._element_note = `"${recorded}" is now "${live}", as you chose last time.`;
         return null;
       }
       const score = scoreCandidate(node, recordedFp, true);
       if (score >= ACT_AT_SCORE && step._strict_pick !== true) return null;
       return { recorded, candidates: [{ name: live.slice(0, 80), score: Number(score.toFixed(2)) }] };
     }
     ```
     Imports: `fingerprintName` from `./accessible_name`, `sameName` from `./resolver`, `ACT_AT_SCORE` from `./choice`.
   - Pass `chosenName` (B3) is added in B3; nothing else here.
   - The `doubt` error is **not** in the fail-fast list at `locators.js:84`: the locator keeps looking within the action budget, so a page still loading gets to show the recorded element. At the deadline it throws the doubt.
3. `runtime/app/cascade.js`: after the dispatch fails, hand the doubt back to the real step.
   - `:170-171` `if (!outcome) { if (a11yStep._doubt) step._doubt = a11yStep._doubt; return false; }`
   - `:227-228` same with `landmarkStep._doubt`.
4. `runtime/app/run.js`
   - `:977` finally: also `delete steps[i]._element_answer; delete steps[i]._saved_element; delete steps[i]._doubt;`.
   - `:1007-1010` `takePickNote(state, step)`: also push `step._element_note` (deduped, like `_pick_note`) and delete it. `nameDoubt` writes the note without a step number; `takePickNote` is called with the step only, so prefix the number where it is called (`run.js:978`, `i` is in scope): pass `i` and push `` `Step ${i + 1}: ${note}` ``.
   - `:1031-1045` `runStepFrame`: add the element answer and recall:
     ```js
     const elementKey = `__element_choice_${i}`;
     if (Object.prototype.hasOwnProperty.call(state.inputs, elementKey)) { /* same as pickKey: STOP_CHOICE stops, else */ step._element_answer = said; }
     else if (ctx.savedPicks && step.identity_bundle) {
       step._saved_element = pickMemory.recall(ctx.savedPicks, `${step.source_step_key || String(i)}@element`,
         fingerprintName(bundleFingerprint(step.identity_bundle, interpolate, state.inputs)));
     }
     ```
   - `:1528`, right after the `badInput` block and **before** the settle retry and the cascade (a different-named element must never reach a string-mode retry, `recoverWithSelector`, which acts on a single match unchecked):
     ```js
     if (primaryErr && primaryErr.elementDoubt) {
       if (!primaryErr.mayHaveActed) askWhichElement(ctx, state, step, page, i, primaryErr.doubt);
       ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
       throw stepFailure(step, i, primaryErr, preShot, state.warnings);
     }
     ```
   - `:1682-1700` after `!recovered`, before `askAboutBlockingPopup`:
     ```js
     if (step._doubt) {
       Object.assign(primaryErr, { elementDoubt: true, doubt: step._doubt, message: `"${step._doubt.recorded}" is not on the page; the closest is "${step._doubt.candidates[0].name}"` });
       if (!guard.acted && !mayHaveActed) askWhichElement(ctx, state, step, page, i, step._doubt);
       ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
       throw stepFailure(step, i, primaryErr, preShot, state.warnings);
     }
     ```
   - New `askWhichElement(ctx, state, step, page, i, doubt)` beside `askWhichOption`: `if (!mayAskPerson(ctx, state, step)) return;` and only when every candidate name is non-empty and the names are distinct (`normLabel`); throws the same fork pause shape with `pickTie: true, element: true, asked: doubt.recorded`, title/text per §3, choices = candidates ranked by score + `None of these, stop the run`. Tracker `fork_paused { si, st: "element", src: "changed" }`.
   - `stepFailure` (`:208-224`): copy `elementDoubt` and `doubt`.
   - Export `askWhichElement`.
5. `runtime/app/server.js`
   - `:1686-1693`: remember with key `${base}${forkInfo.element ? "@element" : ""}`; bind `forkInfo.element ? __element_choice_ : forkInfo.pickTie ? __pick_choice_ : __fork_choice_`.
   - `:2806` parkable: add `&& !runErr.elementDoubt` (a changed element is never handed to an agent round to pick).
6. `runtime/app/fork_pause.js:82-85`: `info.element` header `the element this step uses has changed on the page`, text as `info.text`.
7. Failure kinds and words:
   - `runtime/app/errors.js:52`: add `err.elementDoubt` to the deliberate-stop list (its message is the summary). Message at stop (unwatched): `Step 6 uses "Save". The page now shows "Save changes" instead, so nothing was clicked. Run it yourself once and choose; Conxa keeps your choice.` (built in `run.js` where the doubt is thrown, from `doubt`).
   - `runtime/app/failure_response.js:57`: `if (err.elementDoubt) return "element_changed";` (before `tiedLabels`).
   - `runtime/app/tracker.js:129`: `if (err && err.elementDoubt) return "element_changed";`.
   - `conxa-cloud/backend/app/services/failure_types.py:7`: add `"element_changed"` to `element_moved`.
   - `conxa-builder/python/conxa_compile/conversation/failure_summary.py:51`: `"element_changed": "What this step clicks has a different name on the page now, so nothing was clicked."`; `editor/input_suspects.py:20`: add `"element_changed"` to `FIND_FAILURES`.

Tests:
- `runtime/test/unit/test_ask_below_90.js` (pure, mock roots like `test_resolver_numbers.js`, plus `resolveStep` with a fake page where needed, or headless Chromium like `test_cascade_landmark.js`):
  - recorded "Save", page has one "Save changes": `resolveStep` throws `elementDoubt`, candidate "Save changes", nothing clicked (fails today: clicks).
  - LFB-032 shape: fingerprint "Pick item 27", number-less role signal, one live "Pick item 3": doubt, nothing clicked (fails today).
  - `_element_answer: "Save changes"` → resolves; `_saved_element: "Save changes"` → resolves with `_element_note`; page with both "Save" and "Save changes" + saved → "Save", no note; saved "Save changes" but page shows only "Save draft" → doubt naming "Save draft".
  - `askWhichElement`: same guard matrix as options, plus `destructive: true` → no ask; two candidates with the same name → no ask.
  - run level: a destructive click with a different-named single candidate stops with `element_changed`, never clicks (fails today).
  - `failureKind`, `mapErrorToCode` → `element_changed`; `plainCause` returns the run's own sentence.
  - `test_pick_memory.js`: an `@element` key never collides with an option key of the same step and words.
- `test_cascade_landmark.js`: "t2w variant heals, one click" (`:87`) and "renamed but keeping a word heals" (`:138`) become: no click, `result === false`, `step._doubt.candidates[0].name` is the new label; plus the same step with `_element_answer` set heals with exactly one click. All refusal tests (`:63, 96, 104, 130, 144, 150, 156, 164, 172`) unchanged.
- `conxa-cloud/tests/test_failure_types_and_scoreboard.py`: `kind_of("element_changed") == "element_moved"`.
Near-miss (must not ask): recorded "Open" on a moved row (score 0.88, `lf-row clean`); test id gone, name same ("Show report" 0.56); "File upload" vs "File upload Alt+C then U"; "Pull requests 58 (58)" vs "61 (61)"; "Buy Now" vs "buy now"; a box named only by a caption beside it with a nameless live box (EXEC-10); a nameless icon; a templated `{{name}}` click; a suggestion pick (`self_target`); everything in `test_resolver*.js`, `test_cascade_no_guessing.js`, `test_cascade_destructive.js`, `test_dry_run.js`.

Live check: rebuild packs, then `lf-report clean|reid|renamed|twins|other`, `lf-row clean|reorder`, `lf-inf clean` and `inf2.js`: no question on `clean`, `reid`, `lf-row`; `renamed` asks in My workflows and stops with the plain sentence when scheduled (and the notification shows); answering it, then running again, runs with the "as you chose last time" line and no question.

### Batch B3 — tied elements with different names (LF-6 "ask on a tied element")

1. `runtime/app/resolver.js:319-321`, before `sawAmbiguous = true;`:
   ```js
   // The person named one of the look-alikes (now or on an earlier run): exactly one with that name is taken.
   if (options.chosenName) {
     const named = scored.filter((x) => sameName(options.chosenName, x.c.name || x.c.text));
     if (named.length === 1 && named[0].s >= confidenceThreshold) return { node: named[0].c, score: named[0].s, margin, signalUsed: signal, chosen: true };
   }
   ```
2. `runtime/app/resolution.js:396, 405, 409`: `resolveOpts` gets `chosenName: step._element_answer || step._saved_element || undefined`.
3. `resolution.js:428-451`: when `result.ambiguous`, build `tieDoubt = { recorded, candidates }` from `result.tied[].top` (names deduped by `normLabel`, non-empty, 2–3, ranked by score); if present, `step._doubt = tieDoubt` and add `elementDoubt: true, doubt: tieDoubt` to the thrown `ambiguous` / `landmarkRefused` error. Twins (same names) build no doubt: today's stop.
Tests: tie "Report 2025" / "Report 2026" for recorded "Report" → doubt with both; `chosenName: "Report 2026"` → that one; `chosenName` matching none or two → still ambiguous; two "Edit" → no doubt; landmark tie of "Show full report" / "Show report summary" → doubt on the step after `recoverStep`.

### Batch D — docs (no code)

- `docs/TRD.md:998` (options Replay): the score, `ACT_AT_SCORE`, near matches below 0.90 ask or stop, exact asked beats a saved pick, checkbox groups stop below 0.90.
- `docs/TRD.md:467` and `:1664`: a different name never acts on its own; the landmark and a11y stages offer it as a question.
- `docs/TRD.md:2300-2328` (§13.11 and the "Ties, saved picks" block): replace "Not built: asking on a tied element" with the element question, `@element` memory, `element_changed`, `mayAskPerson`, list rows and the scoreboard not watched.
- `docs/App-Flow.md`: running a workflow from My workflows: the two questions and "None of these"; a list stops at the first row that needs a choice.
- `docs/UI-UX-Brief.md`: My workflows question card wording (§3).
- `TODO.md`: LF-6 "Ask on a tied element" done → `Done.md`; add the TODOs from Risks R3, R6, R7.
- `docs/archive/design/Positioning-Local-First.md` §7's example ("Conxa picks 'QR Recent' on its own") is now superseded; that is the owner's document, so flag it, do not edit.
- `CLAUDE.md` (do not edit; proposed wording for the last two sentences of the "Ask if watched, stop if not" invariant):
  > A candidate that differs from what was recorded (an option near what was asked, an element whose name changed) acts only at a score of 0.90 or more (`choice.js::ACT_AT_SCORE`; options from the match ladder, elements from `resolver.js::scoreCandidate`, so a changed name never reaches it); below it a watched run asks the person with the candidates ranked and "None of these" (`run.js::askWhichOption`, `askWhichElement`, one predicate `mayAskPerson`), and every other run stops. Never in a loop, a list row, a dry run, at a step that cannot be undone, or after the step may have acted; the margin and exact numbers and signs still come first. The person's answer is saved per workflow (`pick_memory.js`, elements under `@element`) and an exact match on the page beats it. Asking on a failed step is not built (TODO LF-6).

---

## 5. Risks

- **R1 Asking too much.** Guarded by: the gate applies only when the name differs or a near rung matched; exact names at any score are untouched (evidence: 13 of 17 low-score finds keep their name). One answer per step and value is saved. Remaining: names that change every run without being an input (a live count "Inbox (274)" → "(275)", a date in a button) ask every watched run and stop every scheduled one; see OD-3. Near matches that used to pick quietly now ask (intended).
- **R2 Bypassing the watched split.** One predicate, `mayAskPerson`, for both questions, which also checks `ctx.scheduled` (not only `answerPopups`). Batch A0 fixes the two callers that claimed to be watched (list rows, nightly scoreboard). The questions are `requires_human: true`; Studio's model cannot answer them (`workflows.py:485-487`). An MCP client with agent recovery on also gets `answerPopups`; the request text says "ASK THE USER" and no outside AI app is registered, so this is the app itself. A changed element is never parked for an agent round (`server.js:2806`).
- **R3 Saved-pick poisoning.** Only a person's click is saved, never "None of these". An exact match on the page always beats it. It must still be offered exactly. Every run that uses it says so. Remaining: no way in the app to forget a wrong answer (`pick_memory.forget` is unwired). New TODO (S): "Forget my choices for this workflow" in My workflows, through the engine so the file naming stays in one place.
- **R4 Loops asking 100 times.** Loops, option bodies and list rows never ask; a list stops at the first row that needs a choice. A step that was answered and still does not resolve stops instead of asking again. Studio's test caps pauses (`_MAX_PAUSES`).
- **R5 Slower failures.** A different-named element now waits out the action budget before asking (so a loading page can still show the recorded one), and a resumed rename goes through the cascade again to reach the landmark stage: a few seconds.
- **R6 Unchecked string-mode retries.** `recoverWithSelector` (transient, re-hover, dialog scope) acts on a single string match without comparing names. With B2 the primary path doubts first and skips the cascade, which covers the usual case. Remaining: an element that only appears in the 250 ms before the transient retry. TODO (S): in string mode for a step with a recorded name, read the match's name and treat a different one as a miss.
- **R7 Presence probes.** An `if_present` / `wait_for_one_of` probe of a renamed element now reads as absent: a renamed cookie button is no longer pressed by its branch (Tier A dismiss patterns still apply).
- **R8 Changed failure kinds.** A strict near pick that used to stop as `bad_input` now stops as `ambiguous`; a rename that used to heal now stops as `element_changed` (cloud kind `element_moved`). The self-heal rate for renames drops to "needed a person" until answers are saved: honest, and what Positioning §9 asks to measure.

---

## 6. Owner decisions

- **OD-1 Asking while a step that cannot be undone lies ahead.** Today a pick before any later irreversible step never asks (`_strict_pick`), and `CLAUDE.md` says so. Most real workflows end in Submit, so with today's rule a watched person would almost never be asked. (a) Keep: stop whenever an irreversible step lies ahead. (b) A watched run asks at any step before the irreversible one; at the irreversible step itself it always stops; near matches still never act on their own there. **Recommended: (b).** The person's explicit choice is not a guess, and it happens before the fact. The plan is written for (b); (a) is one line in `mayAskPerson`.
- **OD-2 Rename heals no longer act unattended.** EXEC-28 (decided earlier today) heals a renamed element in any run. A changed name scores at most about 0.76, so under the 0.90 rule every rename asks (watched) or stops (scheduled). (a) Accept: one answer on a watched run makes later scheduled runs exact. (b) Score renames without the name (the landmark score) so many still act unattended. **Recommended: (a).** Wrong-action rate must be zero, and (b) is the "score alone" the owner ruled out.
- **OD-3 Names that change every run** (live counts, dates) but are not an input. A saved answer cannot help them. (a) Accept for now, and add a TODO: the compiler marks a trailing count it proved volatile on the saved page (`identity_bundle.py:166-175` already makes that judgement), and the runtime compares names without it. (b) Build that now. **Recommended: (a).** None of the test evidence shows it; build it when a first-market portal does.
- **OD-4 The typed-then-picked suggestion and the searched-click rebind** (`build.py::bind_suggestion_picks`, `rebind_searched_clicks`, owner 2026-12-05) stay outside the 0.90 rule. They pick by this run's own input and already fail on none or several. **Recommended: keep as they are.** Otherwise every suggestion pick would ask.
- **OD-5 A value that matches no option at all** (no candidate passes the exact-number gate, e.g. "27" when only "2" and "20" exist). Today it stops in every run and names every valid option. (a) Keep. (b) A watched run asks with the whole list when it has 2–3 options. **Recommended: (a).** It is wrong input. A saved answer would hide a data error on every later run.

---

## Batch list

| Batch | What | Files | Owner |
|---|---|---|---|
| A0 | Who counts as watching: list rows and the nightly scoreboard do not ask | `computer_runtime.py`, `my_workflows.py`, `run_list.py`, `scoreboard.py` | — |
| B1 | Options: score, ask or stop below 0.90, exact beats saved | `choice.js`, `handlers.js`, `run.js`, `fork_pause.js` | OD-1, OD-5 |
| B2 | Elements with a changed name: ask or stop, saved under `@element` | `resolver.js`, `resolution.js`, `cascade.js`, `run.js`, `server.js`, `fork_pause.js`, `errors.js`, `failure_response.js`, `tracker.js`, `failure_types.py`, `failure_summary.py`, `input_suspects.py` | OD-1, OD-2, OD-3 |
| B3 | Tied elements with different names (LF-6) | `resolver.js`, `resolution.js` | — |
| D | Docs, TODO, proposed `CLAUDE.md` wording | `TRD.md`, `App-Flow.md`, `UI-UX-Brief.md`, `TODO.md`, `Done.md` | OD-4 |
