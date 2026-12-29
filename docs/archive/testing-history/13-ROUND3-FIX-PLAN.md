# Local-first dev test: fix plan, round 3 (2026-12-06)

Input: [`09-LOCAL-FIRST-DEV-BUGS.md`](09-LOCAL-FIRST-DEV-BUGS.md), round-3 bugs LFB-036..041. Evidence: [`evidence/LF-DEV/r3/`](evidence/LF-DEV/r3/). Rules: [`12-ASK-BELOW-90-PLAN.md`](12-ASK-BELOW-90-PLAN.md) (owner decision 2026-12-06) and `CLAUDE.md` Key invariants. Branch `local-first`, HEAD `d9d79f4f`.
Status: investigation only. No product code was changed. Line numbers are at `d9d79f4f`.

How to use this plan: same rules as plans 11 and 12. Do the batches in order. Write the regression test first and watch it fail, then change the code. After each batch run `cd runtime && npm test` and, for Python changes, `cd conxa-cloud && pytest -q tests`. Add one `FIX.md` entry per batch (wording given below). "Near-miss" tests are cases that must keep working.

Reproduced during this investigation:
- **LFB-039 / LFB-038**: read from the evidence. In `R3-lf-el-e-twins.txt` and `R3-lf-el-e-tie-unwatched.txt` the `resolve` event shows the role, text and relational signals each matching 2 elements, then the XPath `/html[1]/body[1]/div[1]/button[1]` (durability 0.01) matching 1 and winning. A scan of all 854 `resolve … found` events under `docs/testing/evidence/` finds only these two shapes (26 events, all `lf-el`) where a later signal won after an earlier signal matched several; the one other (`lf-inf`, "Pick item 27" found by its text after the role signal matched 20 others) is a real, much better match and must keep working.
- **LFB-039 prototype**: the resolver change below, applied to a scratch copy of `runtime/app`, turns the twins and the two-name tie into `ambiguous` (2 new tests fail on today's code, pass with the change) and keeps the `lf-inf` shape and a late unique test id resolving. Full runtime unit suite on the scratch copy: see "Suite run" at the end.
- **LFB-036**: read from the shipped pack (`lf-pick1`, select step): its `value_equals` check expects `{{type_…}}`, the asked text. `readFieldValue` returns `"Maharashtra\nMaharashtra"` (label and value); `"maharashtra"` does not contain `"maharastra"`, so the check fails after the pick was made.
- **LFB-037**: the same pack's select step has no `input_binding` key at all (`value` is `{{type_…}}`), so `step.input_binding` is `undefined` in the message.
- **LFB-041**: read: `handlers/conversation.py::_llm_error` returns `str(exc)` for `ProxyUnavailable`, which is `llm_proxy_client.py:300-303`'s internal sentence.
- **LFB-040**: read: `runtime_tool.py::_idle_timeout_s` and `computer_runtime.py::call_tool` (`CONXA_RECOVERY_PARK_TTL_MS` = 15 min on every call).

---

## Batch list

| Batch | Bugs | Files | Owner |
|---|---|---|---|
| R3-B1 | LFB-039 [S1], LFB-038 [S2] | `runtime/app/resolver.js`, `runtime/app/run.js` | none |
| R3-B2 | LFB-036 [S2] | `runtime/app/handlers.js`, `runtime/app/assertions.js`, `runtime/app/run.js` | none |
| R3-B3 | LFB-037 [S3] | `runtime/app/handlers.js` | none |
| R3-B4 | LFB-041 [S2] | `conxa-builder/python/services/llm_proxy_client.py`, `handlers/conversation.py`, `handlers/copilot.py`, `handlers/my_workflows.py` | none |
| R3-OD | LFB-040 [S2] | none until the owner chooses | **owner** |

---

## R3-B1 — LFB-039: twin "Save" buttons, the first is clicked; LFB-038: "Save final" is not offered

### Root cause (one cause, both bugs)

`runtime/app/resolver.js::resolve` (`:258-340`) walks the signals from the sturdiest to the weakest. On a signal that matches several elements it requires the 0.15 margin; when no one clears it, it marks `sawAmbiguous` and **moves on to the next signal**. The next signal is judged on its own: a single match at score ≥ 0.5 wins (`:289-292`). The compiler always adds a recorded absolute XPath as the last signal (durability 0.01). It matches exactly one element, the one at the recorded place. So:
- LFB-039: role, text and relational signals each find both "Save" buttons, scores equal (margin 0), then the XPath finds `button[1]` and it is clicked. The tie the resolver had just seen is thrown away; the pick is by place only. This breaks `CLAUDE.md` "The resolver never picks candidate[0] blindly: the winner must beat the runner-up by uniqueMargin" (the XPath winner beats nobody; the runner-up is its twin).
- LFB-038: same path. The XPath picks "Save draft" (score 0.6), then `resolution.js::nameDoubt` sees a different name and asks with that **one** candidate. The tie doubt for two names (`resolution.js::tieDoubt`, plan 12 B3, already built) is never reached, because `resolve` returned a winner instead of `ambiguous`.

Why the `lf-report twins` case already stops: its pack has no XPath signal (`#go` and the test id match 0), so nothing weaker breaks the tie. Why compile does not prevent it: the recording had one "Save", so the XPath was unique then; compile drops positional signals only for a control repeated on list rows (`TRD.md:1501`, `POSITIONAL_ENGINES`).

### Fix (`runtime/app/resolver.js`, `resolve` only)

A later signal may break an earlier tie only if its winner beats the tied look-alikes by the same margin the resolver asks for everywhere. Exceptions, unchanged: a contract signal (unique test id or DOM id, `isContractSignal`), the recorded `stable_hash` tie-break, and the person's own `chosenName`.

```js
  let sawAmbiguous = false;
  const tied = [];
  // LFB-039: the best score of look-alikes an earlier, sturdier signal could not tell apart. A later signal (an XPath,
  // a structural CSS path) may only pick an element that beats them by the same margin: otherwise it picks by place.
  let tieBest = -Infinity;
  const clearsTie = (c) => score(c, true) - tieBest >= uniqueMargin;
```
- single match (`:291`): `if (s >= confidenceThreshold && (isContractSignal(signal) || clearsTie(candidates[0]))) {` (a refused single match falls to the existing contract branch, then `continue`).
- several matches (`:311`): `if (margin >= uniqueMargin && scored[0].s >= confidenceThreshold && (isContractSignal(signal) || clearsTie(scored[0].c))) {`
- where a tie is recorded (`:326`, after `sawAmbiguous = true;`): `tieBest = Math.max(tieBest, scored[0].s);`

No identity comparison is needed: the descriptors of different signals are different objects, so the rule is by score. An unrelated element that ties with the twins by score is also refused; that fails closed (stop), which is what the invariant asks for.

Result after the fix:
- Twins "Save"/"Save": `ambiguous`; `tieDoubt` returns null (same names); the step goes through the cascade, which refuses as in `lf-report twins` (`locators.js` string mode skips a selector with 2 matches; the step's `selector` is `role=button[name="Save"]`, 2 matches). Watched and unwatched: stop, `More than one thing on the page looks like what this step uses`, zero clicks.
- "Save draft"/"Save final": `ambiguous` with both in `tied`; `resolveStep` sets `step._doubt` from `tieDoubt` (both, ranked); `run.js:1726` asks with both (watched) or stops (unwatched). The answer resumes through `chosenName` (`resolver.js:322-325`), which picks exactly the one named.

### Second change for LFB-038: the stop sentence names every candidate (`runtime/app/run.js::elementChangedMessage`, `:2370`)

Today it names `candidates[0]` only, so an unwatched tie says `The page now shows "Save draft" instead`. Change to:

```js
function elementChangedMessage(i, doubt) {
  const shown = doubt.candidates.map((c) => `"${c.name}"`).join(" and ");
  return `Step ${i + 1} uses "${doubt.recorded}". The page now shows ${shown} instead, so nothing was clicked. `
    + "Run it yourself once and choose; Conxa keeps your choice.";
}
```
Add `elementChangedMessage` to the test-only exports of `run.js` (`:3216` block).

### Tests

`runtime/test/unit/test_resolver.js` (pure, mock roots; signals role 0.95, text 0.85, xpath 0.01):
1. twins: role and text each `[a, b]` with the same name "Save", xpath `[a]` → `ambiguous` (fails today: returns `a`).
2. two names: role `[Save draft, Save final]`, xpath `[Save draft]` → `ambiguous`, `tied[0].top` names both (fails today); with `chosenName: "Save final"` → `Save final`.
3. near-miss: fingerprint "Pick item 27", role signal 20 × "Pick item N" (N ≤ 20), text signal one "Pick item 27" → that one (the `lf-inf` shape).
4. near-miss: role `[a, b]` tie, a lower-durability test id signal matching `b` only → `b` (contract signal still trusted).
5. near-miss: unchanged existing tests "falls through ambiguous signal to a later unique signal" (`:71`) and "stable_hash match acts as tie-breaker" (`:86`).

`runtime/test/unit/test_ask_below_90.js` (headless page, same helpers as "two look-alikes with different names"):
6. page `<div><button>Save draft</button><button>Save final</button></div>`, step recorded "Save" with signals role + `internal:text="Save"` + an XPath to `button[1]` → `resolveStep` throws `ambiguous` and `step._doubt.candidates` names both (fails today: throws `elementDoubt` with one).
7. page with two `<button>Save</button>`, same step shape → `ambiguous`, `step._doubt` undefined, zero clicks (fails today: resolves).
8. `elementChangedMessage(1, { recorded: "Save", candidates: [{ name: "Save draft" }, { name: "Save final" }] })` → `Step 2 uses "Save". The page now shows "Save draft" and "Save final" instead, so nothing was clicked. …`; with one candidate the text is unchanged.

Near-miss (must keep passing): every `test_resolver*.js`, `test_cascade_*.js`, `test_dry_run.js`, `test_ask_below_90.js`, `test_element_descriptor_agreement` fixture (pytest).

### Live retest (tester)

`node r3/scripts/n4.js` with pack `lf-el`:
- `el.html?t=Save&t2=Save`, watched and unwatched: run stops at step 2, page log has **no** `el:Save` and no `el:Pay now`; message says more than one thing looks like it. Run twice.
- `el.html?t=Save+draft&t2=Save+final`, watched: question lists `Save draft`, `Save final`, `None of these, stop the run`. Answer `Save final`: page log `el:Save final`, run goes on. Next watched run: no question, the "as you chose last time" line. Unwatched: stop sentence names both, zero clicks.
- Regression: `lf-el` clean (`t=Save`, single), `lf-report clean|reid|renamed|twins`, `lf-row clean|reorder`, `lf-inf clean` (still finds "Pick item 27" after scrolling).

### Docs

- `docs/TRD.md:1643` (Replay paragraph): after "otherwise it moves to the next signal", add: "A later, weaker signal (an XPath or structural path) may break that tie only when its winner beats the tied look-alikes by the same margin; a unique test id or DOM id, the recorded `stable_hash` and the person's own choice are the only other tie-breakers. Twins at the recorded place are not picked by place (LFB-039)."
- `FIX.md`: **A second identical button no longer gets clicked by its place — 2026-12-06** "If a page showed two buttons that look exactly the same, Conxa pressed the one in the recorded place and carried on. Now it stops and says it cannot tell them apart, and nothing is pressed. When the two buttons have different names, a watched run now shows both of them to choose from, not just one."
- `TODO.md` / `Done.md`: no TODO item names LFB-038/039. Plan 12 listed B3 as built; `Done.md` LF-6 (2026-12-06) entry gets one added line: "Tie with different names now reaches the question with every candidate (LFB-038, round 3)."

---

## R3-B2 — LFB-036: "Maharastra" is picked, then the step fails its own read-back

### Decision under the 0.90 rule (already made by the owner, plan 12 §1)

A one-letter slip scores `1 − 1/longer length` (`choice.js::_nearScore`). "Maharastra" → "Maharashtra" = 1 − 1/11 = 0.909: **acts**, with the "closest match" note. "Recieved" → "Received" = 0.875: asks (watched) or stops. Anything under 0.90 is already stopped before the action (`handlers.js:190`, `matchOption(..., { minScore: ACT_AT_SCORE })`; the throw at `:203` happens before any `selectOption`). So the 0.90 gate is right; no score change. The bug is only in the check after the pick.

### Root cause

The compiled `value_equals` check of a select step expects the asked text (`{{input}}`, pack `lf-pick1`). `assertions.js:384-413` passes on "normalised equal" or "field contains expected". After a near pick the field holds the picked option ("Maharashtra"), which does not contain the asked text ("Maharastra"). The step has acted, its check fails, the step retries (second `pick:sel:Maharashtra`), then fails after 15 s on a page it already changed. The same happens after a person's answer or a saved pick whose label does not contain what was asked (for example "Recieved" answered as "Received").

### Fix (shared root: the step records which option it picked; the check reads that)

1. `runtime/app/handlers.js::_resolveChoiceOption` (`:181-213`), just before `return { option, userValue };`:
   ```js
   // The read-back after a near, answered or remembered pick checks the option that was picked, not the words asked (LFB-036).
   step._picked_label = String(option.label || option.value || "");
   ```
   (All three callers, `:612`, `:632`, `:712`, go through it; checkbox groups do not.)
2. `runtime/app/assertions.js:385`: `const expected = step && step._picked_label ? step._picked_label : interpolate(String(a.expected ?? ""), inputs);`. The native-select read is `label + "\n" + value`, so the label always matches; another option never does.
3. `runtime/app/run.js:981` (the per-step `finally` cleanup): add `delete steps[i]._picked_label;`.

Not changed: `result_probes.js::valueEquals` (a fresh-page re-read, only when a later step asks for it) still compares the asked text; see Limits.

### Tests

- `runtime/test/unit/test_verify.js` (mock page, like "value_equals on a list matches the chosen option's label or its value"): step `{ type: "select", _picked_label: "Maharashtra", validation: { assertions: [{ type: "value_equals", target: "#state", expected: "{{state}}", required: true, timeout_ms: 50 }] } }`, inputs `{ state: "Maharastra" }`, field selected `{ label: "Maharashtra", value: "MH" }` → pass (fails today). Near-miss: same step, field selected "Mumbai City" → fail. Near-miss: no `_picked_label`, a fill step → today's behaviour.
- `runtime/test/unit/test_ask_below_90.js`: `_resolveChoiceOption` with asked "Maharastra" and options incl. "Maharashtra" → returns it and sets `step._picked_label === "Maharashtra"`; asked "Recieved" with "Received" → throws `badInput` with `pickNear`, `_picked_label` not set (the action never happens under 0.90).

### Live retest (tester)

`node r3/scripts/n1.js`, pack `lf-pick1`, input `Maharastra`, watched and unwatched: the run finishes in seconds (not 15 s), page log has `pick:sel:Maharashtra` **once**, the result carries `You asked for "Maharastra". I picked "Maharashtra" (closest match).`. Input `Recieved`-style slip under 0.90 (use any 8-9 letter option with one slip): watched asks, unwatched stops, nothing selected. Regression: exact, reorder (`Recent QR`), saved pick, tie, `Item 27`.

### Docs

- `docs/TRD.md:998` (options Replay): add "After a pick, the step's read-back checks the option that was picked (`step._picked_label`), not the words asked."
- `FIX.md`: **A small typing slip in a list choice no longer fails the step afterwards — 2026-12-06** "When a run was given a name with one letter missing, such as Maharastra, Conxa picked the right item, Maharashtra, but then checked the box against the misspelt word and failed 15 seconds later. It now checks that the item it picked is the one showing. The run finishes, and the result still says which item it picked."

---

## R3-B3 — LFB-037: a stop sentence says `Input "undefined"`

### Root cause

`runtime/app/handlers.js:208` builds `Input "${step.input_binding}" = "${userValue}" is not one of: …`. A select step compiled with no model carries its input only in `value` (`{{type_…}}`); the `input_binding` key is absent (seen in pack `lf-pick1`). The same prefix is at `:689` (checkbox group) and `:745` (date). The input's internal name would not be plain words anyway (`type_choose_qr_recent_qr_old_…`).

### Fix (wording only; keep the phrases `failure_summary.py:90` matches)

- `:208`: `` `"${userValue}" is not one of: ${optionsSummary(choice.options)}` ``
- `:689`: `` `${JSON.stringify(rawValue)} is not a valid subset of: ${optionsSummary(choice.options)}` `` (drop the `Input "…" = ` prefix only)
- `:745`: `` `${JSON.stringify(value)} is not a valid date; send one like 2026-09-25` ``

The full option list stays (OD-5). `conxa-cloud/tests/test_failure_catalog.py:60` keeps passing (it matches on `is not one of:`).

### Tests

`runtime/test/unit/test_ask_below_90.js`: `_resolveChoiceOption` on a step **without** `input_binding`, asked `Item 27`, options `Item 2, Item 3, Item 20` → message is `"Item 27" is not one of: …` and does not contain `undefined` or `Input "` (fails today).

### Live retest

`node r3/scripts/n1.js` with `Item 27`, `<10`, `$100`, `C#`: `Step 2 (select) failed: "Item 27" is not one of: Choose..., QR Recent, …`. No `undefined`.

### Docs

- No doc change (wording). `FIX.md`: **A stop message no longer shows the word "undefined" — 2026-12-06** "When a run was given a value that is not in a list, the message started with a confusing "Input undefined". It now just says the value is not one of the choices and lists them."

### Not fixed here (flag)

`handlers.js:682` reads a checkbox group's value as `inputs[step.input_binding]`. A checkbox-group step compiled without `input_binding` (as above) would read `undefined` and fail. Not seen in round 3. New TODO (S, BUILD): "A checkbox-group step compiled with no model has no `input_binding`; read the input name from its `value` like the select step does, or have compile always set it. Check with a no-model compile of a checkbox group."

---

## R3-B4 — LFB-041: "Cloud LLM proxy stream ended without a result (llm_all_providers_failed)"

### Root cause

`services/llm_proxy_client.py:300-303` raises `ProxyUnavailable("Cloud LLM proxy stream ended without a result (…)")`; that sentence is for the log. `handlers/conversation.py::_llm_error` (`:223-232`) returns `str(exc)` for `ProxyUnavailable`, `QuotaExceeded` and `CloudUnreachable`, and `:185-187` puts it into the error card and the `_CommandError` the composer shows in red. The same raw text reaches the person from `handlers/copilot.py:187-195` and `handlers/my_workflows.py:123, 141` (My workflows chat). The renderer has plain words per code (`errorMessages.ts:25-40`) but the card body and the composer line use the backend message.

### Fix (one plain sentence per failure, at the exception module; the raw text stays in the log)

1. `conxa-builder/python/services/llm_proxy_client.py`, below the exception classes:
   ```python
   def plain_ai_error(exc: Exception) -> str:
       """What a person reads when the AI could not answer. The exception's own text is for the log only (LFB-041)."""
       if isinstance(exc, QuotaExceeded):
           return "This workspace has used this month's AI allowance. Your admin can add more, or it renews next month."
       if isinstance(exc, ProxyUnavailable):  # before CloudUnreachable, its parent: the cloud answered
           return "The AI is not answering right now. Nothing was changed. Try again in a minute."
       if isinstance(exc, CloudUnreachable):
           return "Conxa cannot reach the internet right now. Nothing was changed. Check your connection, then try again."
       return "The AI could not answer just now. Nothing was changed. Try again in a minute."
   ```
2. `handlers/conversation.py::_llm_error`: return `plain_ai_error(exc)` instead of `str(exc)` in the three non-entitlement branches (codes unchanged: `quota_exceeded`, `llm_no_output`, `cloud_unreachable`).
3. `handlers/copilot.py:187-195`: same, `plain_ai_error(exc)` for `QuotaExceeded`, `ProxyUnavailable`, `CloudUnreachable`.
4. `handlers/my_workflows.py:123` (`_chat_goes_to`) and `:141` (`cmd_run_chat`): `plain_ai_error(exc)`. Keep `:143`'s existing plain sentence.
5. The internal text stays in the logs: the cloud logs `llm_stream_failed … message=llm_all_providers_failed` (`conxa-cloud/backend/app/api/llm_proxy_routes.py:369`) and the exception keeps its own message. Nothing to add.

Company AI: a workspace on its own AI reaches it directly; when that fails the same `CloudUnreachable` family is raised and the same plain sentence is shown. No fallback is added (`CLAUDE.md` company-AI invariant unchanged).

### Tests (`conxa-cloud/tests/test_conversation_handlers.py`, next to `test_an_llm_error_becomes_an_error_card_in_the_thread`)

- `stream_llm` raising `ProxyUnavailable("Cloud LLM proxy stream ended without a result (llm_all_providers_failed)")` → `_CommandError.code == "llm_no_output"`, its message and the error card's body are `The AI is not answering right now. …`, and neither contains `LLM`, `proxy` or `llm_all_providers_failed` (fails today).
- Same with `CloudUnreachable("…")` → `cloud_unreachable` with the internet sentence.
- A unit test of `plain_ai_error` for the four branches (can live in `test_llm_proxy_client_error_detail.py`).
- My workflows chat: `cmd_run_chat` with `_ask_running_ai` raising `ProxyUnavailable` → `ai_unavailable` with the plain sentence (next to the existing `cmd_run_chat` tests in `conxa-cloud/tests/test_run_chat.py`).

### Live retest (tester, V7)

Restart the dev backend with invalid provider keys (as in V7). In Chat send any message, then Try again: the card and the red line read `The AI is not answering right now. Nothing was changed. Try again in a minute.` Backend log still has the `llm_stream_failed … llm_all_providers_failed` line. Repeat in My workflows chat. Then stop the backend entirely: the internet sentence. Still not run: V7's compile path (needs a recording through the app).

### Docs

- No architecture change. `FIX.md`: **When the AI is down, the chat now says so in plain words — 2026-12-06** "If the AI service was not answering, the chat showed a technical message full of internal names. It now says the AI is not answering right now, that nothing was changed, and to try again in a minute. The same goes for the chat in My workflows."

---

## R3-OD — LFB-040: the engine stays alive 16 minutes after every run [owner decision, no change planned]

### What happens, in plain words

When you run a workflow from My workflows, Conxa starts a helper program (the engine) that drives the browser. After the run it keeps the engine waiting in case you need it again, then closes it. It waits 16 minutes, not 2. The reason: if a run stops to ask you a question, the engine holds that page open for up to 15 minutes while you decide (BUILD-96 (3): a paused test used to die after 5 minutes). Today that 16-minute wait is applied to **every** run, also the ones that never asked anything. The browser itself is closed; only the engine waits, at below-normal priority. How much memory it holds while waiting was not measured in round 3.

Found while reading: the same idle timer also cuts short a run handed over to the person (`handover.js`, `CONXA_HANDOVER_PARK_TTL_MS`, 30 minutes): after 16 minutes of no activity the engine is closed even though the handover allows 30. Worth checking under any option.

### Options

| | What | Good | Bad |
|---|---|---|---|
| **A. Wait long only while a run is waiting for someone** (recommended) | After each engine call, Python looks at the answer: if a run is parked (the answer carries `_meta` `conxa/fork`, `conxa/guard`, `conxa/agent_span`, `conxa/proof_wait` or `conxa/handed_off`), keep the engine for that wait plus a minute; otherwise close it after 2 minutes. One function, `runtime_tool.py::call_runtime_tool`'s `finally` (`:415-422`) and `_idle_timeout_s`. | Matches the 2-minute promise for ordinary runs; a question still gets its 15 minutes. Small change, easy to test with a fake response. | Python must know the list of "parked" answers; a new kind of park added to the engine later must be added there too, or it is cut to 2 minutes. |
| B. Let the engine decide | Before closing, Python asks the engine "is anything waiting?" (a small status call) and keeps it if yes. | Always right, also for future kinds of waiting. | A new engine tool or status field, Python and runtime both change, an engine update ships with it. More work for the same result today. |
| C. Keep 16 minutes, or shorten the question window | Keep as is, or make the question wait (and so the engine wait) shorter, for example 5 minutes. | No code (keep), or one constant (shorten). | Keep: misses the 2-minute idle target on 8 GB laptops (LF-10). Shorten: a person who steps away for 6 minutes loses the waiting page and must run again. |

**Recommendation: A.** It fixes the common case (no question asked) with one small change and keeps the safety that BUILD-96 (3) added. Measure the waiting engine's memory with `scripts/measure_memory.py` before and after (LF-10). Tests if chosen: `conxa-cloud/tests/test_studio_test_status.py` (or a new `test_runtime_tool_idle.py`): a fake response with `_meta["conxa/fork"]` arms the long timer, a plain finished response arms 120 s.

Owner question: **A, B or C?** (and, separately, should a handover keep the engine for its full 30 minutes?)

TODO: add under LF-10: "LFB-040: engine idles 16 minutes after every run (park window). Owner choice pending, see `docs/archive/testing-history/13-ROUND3-FIX-PLAN.md` R3-OD."

---

## Limits and new TODOs (implementer adds to `TODO.md`)

- `result_probes.js::valueEquals` (a later step's fresh-page re-read of an earlier field) still compares the words asked, not the picked option. After a near pick it can answer "no". Not seen in round 3. TODO (S, RT): "carry the picked label into the notebook the probe reads".
- Checkbox group with no `input_binding` (R3-B3, above).
- A handover park longer than the engine's idle wait (R3-OD, above).
- An element that ties by score with twins but sits elsewhere on the page is now refused as well (R3-B1). This fails closed. If a real portal shows it, the person's answer (`chosenName`) resolves it only when the names differ; same-name twins still stop (plan 12, unchanged).

## Invariants checked

- "The resolver never picks candidate[0] blindly": R3-B1 enforces it across signals; no gate value changes (0.5 and 0.15 unchanged).
- "Ask if watched, stop if not", 0.90 rule, irreversible step never asks: unchanged; R3-B1 only makes an existing question reachable, through `mayAskPerson`.
- No AI while a run runs: none of these batches calls a model.
- Default wording is plain: R3-B1 (stop sentence), R3-B3 and R3-B4 remove internal names; the raw text stays in logs and the details view.
- Company AI never falls back to Conxa's: R3-B4 changes only the words shown.
- No invariant needs to change. No owner decision is needed except R3-OD.

## Suite run (prototype of R3-B1 on a scratch copy)

Scratch copy of `runtime/app` + `runtime/test/unit` with the three `resolve` edits above and the 4 prototype tests (R3-B1 tests 1-4): 1624 tests, 1614 pass, 6 fail. The same 6 fail on the scratch copy **without** the change (4 in `test_cascade_landmark.js`, plus `test_cli_sync.js` and `test_min_host_gate.js`); they are artifacts of running outside the repo (the repo baseline `evidence/LF-DEV/r3/baseline-runtime.txt` is 1632/1632). So the change caused no failure. Tests 1 and 2 fail on today's resolver and pass with the change; 3 and 4 pass on both. The implementer must still run `cd runtime && npm test` in the repo.
