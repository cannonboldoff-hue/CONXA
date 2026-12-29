# Local-first dev test: fix plan (2026-12-06)

Input: [`09-LOCAL-FIRST-DEV-BUGS.md`](09-LOCAL-FIRST-DEV-BUGS.md) (LFB-001..030, G1..G8). Branch `local-first`, HEAD `e9835cf6`.
Status: investigation only. No product code was changed. Line numbers are at `e9835cf6`.

How to use this plan:
- Do the batches in order. Each batch touches its own files, so a batch can be committed and tested before the next starts.
- Within a batch, write the regression tests first and watch them fail, then change the code.
- "Near-miss" tests are cases that must keep working. They are as important as the bug test: they stop a fix from making runs refuse ordinary pages.
- After each batch: `cd runtime && npm test` and `cd conxa-cloud && pytest -q tests` (the parts named). Add a `FIX.md` entry per `CLAUDE.md`.
- Batches marked **[owner]** contain a change in behaviour the owner should confirm first (see "Owner decisions"). The plan gives the recommended answer so the batch can be built as soon as the owner agrees.

Reproduced during this investigation (cheap repros): LFB-001..004 (`node docs/testing/evidence/LF-DEV/scripts/probe_b.js`, identical output to the log), LFB-008, 009, 011 (direct calls of `run_list`), LFB-014 (`nextAfter(parseCron("0 9 31 2 *"))` returns `null`), LFB-023 (`node runtime/check_app_layer_files.js`: 7 problems). The others were confirmed by reading the code path named below; the tester's 2/2 evidence stands.

---

## Batch list

| Batch | Bugs | Why this order |
|---|---|---|
| B0 | LFB-023 | Blocks every fresh dev stack and every release build |
| B1 | LFB-001, 002, 003, 004 | S0 wrong option. One file pair (`choice.js`, `pick_memory.js`) |
| B2 **[owner]** | LFB-015, 016 (closes G1) | S0 popups answered on the person's behalf. `dismiss_patterns.js` |
| B3 **[owner]** | LFB-021 | S0 a different button clicked. `resolution.js`, `resolver.js` |
| B4 **[owner for 019]** | LFB-017, 018, 019, 020 | S0 false "Done" after the last step, plus the 30 s stall in the same code |
| B5 **[owner for 005]** | LFB-005, 006, 007, 008, 009, 010, 011 (part of G5) | S0/S1 lists. `scheduled_list.py`, `run_list.py` |
| B6 | LFB-022, 026, 028, 030 | S1/S2 runtime: download check, late overwrite, false drift warning, plain failure words |
| B7 | LFB-024, 025 | S1 AI-fix guard (cloud) |
| B8 | LFB-012, 013, 014 | S2 pure rules not yet wired, and schedule validation |
| B9 | LFB-027, 029 | S2/S3 video card and old product words |

---

## B0 — LFB-023: runtime cannot be built

**Root cause.** `runtime/app-layer-files.json` has no entries for `pick_memory.js`, `run_slot.js`, `site_rules.js`. `server.js`, `run.js` and `scheduler_daemon.js` require the first two. The guard (`runtime/check_app_layer_files.js`) runs only in `.github/workflows/build-runtime-app.yml:87` and `scripts/build-app-local.ps1:49`, never in `npm test` (`runtime/package.json:15`), so the 1565/1565 baseline hid it.

**Change.**
1. In `runtime/app-layer-files.json` `files`, add three entries next to the other pure modules (same shape as `date_picker.js`):
   - `{ "name": "pick_memory.js", "profile": "default", "_note": "run.js and server.js require it directly: options a person chose when a pick fitted several." }`
   - `{ "name": "run_slot.js", "profile": "default", "_note": "server.js and scheduler_daemon.js require it directly: one run at a time across the app and the scheduler." }`
   - `{ "name": "site_rules.js", "profile": "default", "_note": "Pure site rules (dates and numbers, row across pages, page ready, notices, download arrived); dismiss_patterns.js requires it after B2." }`
2. `runtime/package.json` `"test"`: `"node check_app_layer_files.js && node --test \"test/unit/*.js\""`, so a missing file fails `npm test`.

**Test.** `node runtime/check_app_layer_files.js` exits 0. `npm test` fails if one entry is removed again (check by hand once).
**Risk.** None. **Docs.** None (build config).

---

## B1 — LFB-001..004: wrong option picked

**Root cause (all four).** `runtime/app/choice.js:11-17` `_norm` keeps only `a-z0-9`. Two different non-Latin labels both become `""` (LFB-001), `+`/`-` signs vanish (`A+`=`A-`, `-500`=`500`), and the point or comma inside a number becomes a word break, so `500.75` and `1,500` contain the "word" `500` and pass `_codesAgree` (`choice.js:36-39`) and rung 4 (`choice.js:100`) (LFB-004). `runtime/app/pick_memory.js:11` copies the same normaliser into the saved-pick key (LFB-002). LFB-003: rung 4 (`choice.js:100`) accepts any option that contains every asked word, so an extra "Not"/"Non" turns a value into its opposite.

**Change (fix once, in `choice.js`; `pick_memory.js` reuses it).** Prototyped in scratch against 36 cases including all existing near-match tests; all pass.

1. Replace `_norm` (`choice.js:11-17`) with:
```js
function _norm(s) {
  return String(s == null ? "" : s).normalize("NFC").toLowerCase()
    // Letters and digits of any script are kept, and so are the marks that change a value: a sign ("A+", "-500")
    // and a number's own point or comma ("500.75", "1,500"). Everything else separates words.
    .replace(/[^\p{L}\p{M}\p{N}+\-.,]+/gu, " ")
    .replace(/(?<!\p{N})[.,]|[.,](?!\p{N})/gu, " ")
    .replace(/(?<=[\p{L}\p{N}])[+-](?=[\p{L}\p{N}])/gu, " ")
    .replace(/(^|\s)[+-]+(?=\s|$)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
```
2. Replace `_codesAgree` (`choice.js:35-39`) with a number-aware word test, and add the negation guard:
```js
// Words with a digit in them (account numbers, ids, amounts, years): a near match must carry each one whole.
// "500" and "500.00" are the same number; "007" and "7" are not the same code.
const _PLAIN_NUMBER = /^[+-]?(0|[1-9]\d*)(\.\d+)?$/;
function _sameWord(a, b) {
  return a === b || (_PLAIN_NUMBER.test(a) && _PLAIN_NUMBER.test(b) && Number(a) === Number(b));
}
function _hasWord(words, w) {
  return words.some((x) => _sameWord(x, w));
}
function _codesAgree(wanted, text) {
  const have = text.split(" ");
  return wanted.split(" ").every((w) => !/\p{N}/u.test(w) || _hasWord(have, w));
}
// A word that turns an option into its opposite: "Applicable" never picks "Not Applicable".
const _NEGATIONS = new Set(["not", "no", "non", "never", "without", "नहीं", "गैर"]);
function _addsNegation(wanted, text) {
  const asked = new Set(wanted.split(" "));
  return text.split(" ").some((w) => _NEGATIONS.has(w) && !asked.has(w));
}
```
3. Rung 4 (`choice.js:100`): `(text) => { const have = text.split(" "); return words.every((w) => _hasWord(have, w)); },`
4. Rung 5 (`choice.js:102`): replace `/[0-9]/` with `/\p{N}/u`.
5. Near loop (`choice.js:106`): `hit = _rung(opts, (o) => _codesAgree(normRaw, read(o)) && !_addsNegation(normRaw, read(o)) && rule(read(o)));`
6. Export it: `module.exports = { normLabel: _norm, matchOption, ... }`.
7. `pick_memory.js:11`: replace the local `norm` with `const { normLabel: norm } = require("./choice");` (no cycle: `choice.js` requires nothing). Old saved keys for plain ASCII words are unchanged; keys for non-Latin or signed values change, so the person is asked once more, which is safe.

**Regression tests.** `runtime/test/unit/test_choice_near_match.js` and `test_pick_memory.js` (use the existing `pick(value, labels, how)` helper):
- Must be `null` (strict and not strict): `गोवा`/[`दिल्ली`], `गोवा`/[`दिल्ली`,`Other`], `A+`/[`A-`,`B+`], `-500`/[`500`,`1000`], `500`/[`-500`,`5000`], `500`/[`500.75`,`5000`], `500`/[`1,500`,`5,000`], `José`/[`Jos`,`Zed`], `Applicable`/[`Not Applicable`,`Other`], `Approved`/[`Not Approved`,`Pending`], `Resident`/[`Non-Resident`,`Foreign`], `No`/[`Not applicable`,`Yes`], `007`/[`7`,`8`].
- Near-miss, must still pick: `गोवा`/[`गोवा`,`दिल्ली`]→`गोवा`; `a+`/[`A+`,`A-`]→`A+`; `josé`/[`José`]→`José`; `Not Applicable`/[`Not Applicable`,`Applicable`]→`Not Applicable`; `500`/[`Rs 500`,`Rs 5000`]→`Rs 500`; `500`/[`Rs. 500.00`,`Rs. 5000.00`]→`Rs. 500.00`; `INV-7`/[`INV-7 old`,`INV-70`]→`INV-7 old`; `Other!`→`Other`; `male.`→`Male`; `1 May`/[`11 May`,`1 May 2026`]→`1 May 2026`. Every existing case in `test_choice.js` and `test_choice_near_match.js` unchanged.
- `test_pick_memory.js`: `keyOf("s","महाराष्ट्र") !== keyOf("s","गोवा")`, `keyOf("s","A+") !== keyOf("s","A-")`, `keyOf("s","-500") !== keyOf("s","500")`, `keyOf("s"," QR ") === keyOf("s","qr")`; a pick remembered for `😀` is not recalled for `महाराष्ट्र`.

**Risk.** Low. A near pick that relied on a stripped sign or decimal now refuses (fails closed, lists the options). **Docs.** `docs/TRD.md` §7.2 "Choice controls": one sentence that signs, decimals and non-Latin letters are part of a value and an added "not/non" never matches.

**Adjacent, not fixed here (add to `TODO.md`).** `runtime/app/fork.js:48-50` and `compiler/outcome_fork.py:77-78` normalise popup button labels and titles the same ASCII-only way. A non-Latin recorded popup then has no usable signature and is never matched, so the run stops (fails closed, F10 passed). Fix both sides together with `decision_surface_cases.json` when non-Latin popups are recorded.

---

## B2 [owner: OD-1] — LFB-015, LFB-016: Accept pressed, "Close account" pressed

**Root cause.** `runtime/app/dismiss_patterns.js:31-51` `KNOWN_DISMISS_SELECTORS` is an accept-first list (8 accept entries) by an older design rule written in its header ("Accept/close affordances ONLY. Never decline buttons"). `dismissKnownOverlay` (`:62-88`) clicks `locator.first()` of every selector with no label check at all, including learned selectors (`learned_dismissals.js`), so a host that once learned `#onetrust-accept-btn-handler` keeps pressing it. The decline-first rule `site_rules.js:117-122 noticeButton` exists but is not called. The label gate `isSafeDismissLabel` (`:96-107`) is applied only to the agent-nominated path and matches words anywhere in the label, so "Close account", "Cancel subscription", "Skip payment" pass. The only other guard, `cascade.js:302 isDecisionDialog`, needs two or more buttons (`fork.js:220`), so a one-button "Close account" or "Accept terms" dialog reaches the ladder.

**Change.**
1. `dismiss_patterns.js`: make the label gate whole-label. Replace `DISMISS_ALLOW_RE` with:
```js
// The whole label is a way out and nothing else: "Close" yes, "Close account" / "Skip payment" / "Cancel subscription" no.
const DISMISS_ALLOW_RE = /^(close|dismiss|cancel|skip|not now|no thanks|maybe later|later|×|✕|✖|x|close (this )?(dialog|window|pop-?up|modal|banner|notice|message|panel))[.!]?$/i;
```
   Keep `DISMISS_DENY_RE` and the order in `isSafeDismissLabel` (deny first, then allow on the trimmed label, then the empty-label rule).
2. Replace `KNOWN_DISMISS_SELECTORS` (keep it ≤ 25 entries, no accept wording):
```js
  // ── Named consent toolkits: their reject / close controls ──
  "#onetrust-reject-all-handler", "#onetrust-close-btn-container button", "#CybotCookiebotDialogBodyButtonDecline",
  ".iubenda-cs-reject-btn", ".cmplz-deny", ".cky-btn-reject",
  // ── Any button of something that calls itself a cookie or consent notice: site_rules.noticeButton picks which ──
  "[id*='cookie' i] button", "[class*='cookie' i] button", "[id*='consent' i] button", "[class*='consent' i] button",
  // ── Close affordances, scoped to dialog/modal chrome only ──
  "[role='dialog'] button[aria-label*='close' i]", "[role='alertdialog'] button[aria-label*='close' i]",
  "[aria-modal='true'] button[aria-label*='close' i]", ".modal button[class*='close' i]",
```
   Rewrite the header's "Safety rules" to: never Accept/Agree/Allow; a cookie or privacy notice is declined or closed only through `site_rules.noticeButton`; any other popup only by a whole-label close (`isSafeDismissLabel`); every candidate, learned or known, is read before it is clicked.
3. `runtime/app/page_scripts.js:1187` `dismissLabelInfo`: also return the surrounding notice, so one page function serves both paths:
```js
function dismissLabelInfo(el, dialogSel) {
  const name = (b) => (b.getAttribute("aria-label") || b.innerText || b.getAttribute("title") || "").trim().slice(0, 120);
  const box = el.closest(dialogSel + ', [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="onetrust" i], [id*="cybot" i]') || el.parentElement;
  return {
    label: name(el),
    inDialogChrome: !!el.closest(dialogSel),
    noticeText: box ? String(box.innerText || "").replace(/\s+/g, " ").slice(0, 400) : "",
    noticeButtons: box ? Array.from(box.querySelectorAll('button, [role="button"]')).slice(0, 12).map(name) : [],
  };
}
```
4. `dismissKnownOverlay` loop: for each selector with `n >= 1`, look at up to 5 matches (`locator.nth(k)`), read `info = await evalOn(el, pageScripts.dismissLabelInfo, DIALOG_CHROME_SEL, timeoutMs)`, skip on `EVAL_TIMED_OUT`/error, click only when `safeToDismiss(info)`, then `break` (one click per selector). Add:
```js
const { noticeButton } = require("./site_rules");
// A cookie or privacy notice is declined or closed (never accepted); anything else only by a plain close.
function safeToDismiss(info) {
  return noticeButton(info.noticeText, info.noticeButtons) === info.label
    || isSafeDismissLabel(info.label, { inDialogChrome: info.inDialogChrome });
}
```
   Move `DIALOG_CHROME_SEL` above `dismissKnownOverlay`. A banner that offers only "Accept" is then left alone and the step fails as an intercepted click, which is the correct stop.
5. `cascade.js:313-317` comment: "accept/close affordances" becomes "decline/close affordances".

**Regression tests.** `runtime/test/unit/test_dismiss_patterns.js` (mock page: add `nth: () => ({ evaluate, click })` returning per-selector `labels`):
- List hygiene: flip "Never decline" to `!/accept|agree|allow|optin|opt-in/i.test(sel)` for every selector.
- Banner "We use cookies" with [Accept all, Reject all]: only "Reject all" clicked. Banner with only [Accept all]: nothing clicked, returns `null`. Dialog "I accept the new terms of service." with [Accept terms]: nothing. Dialog "Your account is inactive." with aria-label "Close account": nothing. A learned `#onetrust-accept-btn-handler` labelled "Accept all": not clicked.
- `isSafeDismissLabel` false for: "Close account", "Cancel subscription", "Skip payment", "Discard and close", "Close the deal", "Cancel order", "Close books". Existing true list (`Close, ×, ✕, No thanks, Not now, Skip, Maybe later, Dismiss, Cancel`) stays true; add "Close dialog" true.
- Near-miss: newsletter dialog with aria-label "Close" × button is still closed (fixture F5 passed); consent banner with [Accept, Close] → "Close"; [Manage, ×] → "×".
- Update the existing clicked-selector tests (`#truste-consent-button`, `.cmplz-accept`, `#onetrust-accept-btn-handler`) to the new decline selectors with matching labels.
- `runtime/test/e2e/integration_overlay_dismiss.js` (run by hand): re-run; update expected clicks to decline buttons.
- Live: re-run `run.js lf-report cookie2|cookie1|agree|closeacct|news|discard` (scripts in `evidence/LF-DEV/scripts/`): cookie2 logs `popup:Reject all`; cookie1/agree/closeacct log no `popup:` line and the run fails as "Another element was covering the target"; news still closes.

**Risk.** Medium. Runs on sites with an unrecorded accept-only banner now stop instead of passing. Most recorded workflows clicked the banner themselves during recording (a recorded step is the person's own act and is unaffected), and a saved sign-in usually holds the consent cookie. **Docs.** `docs/TRD.md` §10 (Tier A known-pattern ladder paragraph, line ~1581) and §10.1; `TODO.md` LF-9 "Left": cookie-notice rule now wired.

---

## B3 [owner: OD-2] — LFB-021: a different button clicked when the recorded one is gone

**Root cause.** EXEC-28 landmark recovery: `runtime/app/cascade.js:219-234 recoverByLandmarks` searches every element of the recorded kind; `resolution.js:331-337 landmarkFingerprint` deletes every name field before scoring, and `resolver.js:243` admits a candidate when it merely shares the section heading or a nearby label (`corroboratingClues`). Nothing compares the old and new names, so the only other button in the section ("Close my account") is taken with margin 1. The same rule crosses a shadow root ("Shadow action" → outer "Show detail"). It runs with no AI at ceiling 2, so scheduled runs do it too.

**Change (recommended answer to OD-2).**
1. `resolution.js:331-337 landmarkFingerprint`: before deleting the name fields, keep them in one field the resolver can read:
   `out.recorded_name = [fp.aria_label, fp.inner_text, fp.label_text, fp.title, fp.alt, fp.placeholder, fp.value_label].filter(Boolean).join(" ");`
2. `resolver.js`: add a pure check and use it in the strict filter at `:243`:
```js
const { isIrreversibleLabel } = require("./fork");
const _RENAME_STOP = new Set(["the", "and", "for", "your", "you", "this", "our", "with", "from"]);
const _nameWords = (s) => new Set(String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !_RENAME_STOP.has(w)));
// LFB-021: a renamed element is the same one only when its new name keeps a word of the old one, and never when the new
// name reads as a step that cannot be undone while the old one did not. A nameless icon keeps the landmark-only rule.
function slightRename(fp, node) {
  const was = String((fp && fp.recorded_name) || "");
  const now = String((node && (node.name || node.text)) || "");
  if (isIrreversibleLabel(now) && !isIrreversibleLabel(was)) return false;
  const old = _nameWords(was);
  if (!old.size) return true;
  return [..._nameWords(now)].some((w) => old.has(w));
}
```
   `if (strict) candidates = candidates.filter(c => !contradicts(c, fingerprint) && corroboratingClues(c, fingerprint).length && slightRename(fingerprint, c));`
   `fork.js` requires only `choice.js`, so there is no cycle. Run `node app/check_recovery_purity.js` (if present in the suite) after the change.

**Regression tests.** `runtime/test/unit/test_cascade_landmark.js`:
- New: page with section "Reports", label "Client name", recorded button "Show report" removed and one button "Close my account" added → no click, result `false`, `landmarkRefused`. Same with "Delete report" (shares "report" but reads irreversible) → no click.
- New near-miss (must heal): recorded "Show details" (all ids/test ids gone) replayed as "Show order details" in the same section → heals, one click.
- Existing "renamed mutator button heals" (`Go` → `Dispatch`) and "t2l heals" (`Show details` → `View breakdown`): these are exactly the no-shared-word heals OD-2 removes. With the owner's yes, change both to assert refusal and zero clicks; add a `docs/testing/fixtures/recovery-fixture.html` variant `v=t2w` ("Show details" → "Show all details") so a landmark heal is still proven end to end.
- Existing "two look-alikes", "lone button shares nothing", "different test id", "too many" stay as they are.
- Live: `run.js lf-report other` fails at step 4 with no `CLOSE-ACCOUNT-clicked`; `run.js lf-frames noshadow` fails with no outer click; `lf-report renamed` ("Show the report") still passes.

**Risk.** Medium: fewer heals of large renames; each now stops and names the step instead. **Docs.** `docs/TRD.md` §10.1 (landmark recovery, EXEC-28): the shared-word rule.

---

## B4 — LFB-017, 018, 019 [owner: OD-3], 020: false "Done" after the last step

**Shared root cause.** The plan's last acting step is proven only by the completion gate (`run.js:414-488 confirmCompletedInner` → `completion.js:105-231 waitForCompletion`) when the compiler gave it no `effect` block (every non-commit click: `compiler/effects.py:78-107 classify_kind` returns `None`). The gate:
- reads failures only through `fault_classify.js:89-97 classifyCompletionFailure`, which on purpose leaves out "validation" and needs English failure words, so a red `role="alert"` "Client name is not registered." beside an `aria-invalid` field is not seen (LFB-017). `detectFault` (`run.js:270`), which has the fuller rules, runs only for a step that already failed (`run.js:1590`).
- never looks for a sign-in page or a robot check after the step: `human_check.js:24` runs only before a step (`run.js:1361`), and sign-in detection only runs at preflight (LFB-018).
- ends `"done"` as soon as a data-changing request started and the page is quiet (`completion.js:155-157, 181-212`); `gateAnswer` (`run.js:510-519`) turns that into a "completed" yes. A click that only sends an analytics POST is therefore "Done" (LFB-019).
- keeps a data-changing request "open" until Playwright's `requestfinished`, which does not fire while the page leaves the reply body unread (`evidence.js:210-212`, `page_status.js:73-75`), so each such step waits the 30 s grace (LFB-020).

### LFB-020 change
- `runtime/app/evidence.js` `on("response")` (`:189`): right after `entry.s = status;` add `entry.open = false;` (an answered request is no longer pending; keep it in `openReqs` so a later `requestfailed` is still read).
- `runtime/app/page_status.js` `attach` `on("response")` (`:46`): when `isMutation(req)`, add `mutState(page).open.delete(req);` before the refused-status check.
- Tests: `test_completion.js` (or `test_evidence.js`): a mock mutation request that gets a `response` but never `requestfinished` → `pendingMutations()` is 0 after the response; a request with no response yet is still pending (near-miss: an upload still sending stays pending). Live: `R-lf-row-clean` runs in about 5 s, no "still sending data" warning.

### LFB-019 change [OD-3]
- `completion.js` `waitForCompletion`: track whether the page itself showed that the work started. Inside the loop, after `urlNow`:
```js
const visible = c.busy || newTexts(sample, baseline).length > 0 || (urlNow && urlNow !== baseUrl) || !!(nb && nb.sawVisibleStart());
if (visible) sawVisible = true;   // declare `let sawVisible = false;` with the other flags
```
   Use `visible ||` in the existing `started` condition (keep its other terms). In the `"done"` result add `...(full && !quiet && !sawVisible ? { requestOnly: true } : {})`.
- `evidence.js` notebook: add `sawVisibleStart() { if (state.downloads || state.newPages) return true; for (const [p, url0] of urlAtOpen) { const u = safeUrl(p); if (url0 && u && u !== url0) return true; } return false; },`
- `run.js:630` in `proveStep`:
```js
// A data request alone does not show that an ordinary click finished: an analytics beacon looks the same (LFB-019).
const weak = gate && ((gate.quiet && !proof.safeToRepeat(step)) || (gate.requestOnly && !effect && proof.safeToRepeat(step)));
const g = weak ? "cant_tell" : gateAnswer(gate);
```
   A step with an `effect` block keeps its own checks (`request_chain` with the recorded route is still a witness). A step that cannot be undone keeps "the app accepted the request" as before.
- Tests: `runtime/test/fixtures/proof_must_not_pass.json` add the case "click sent only a background POST; nothing on the page changed; the recording saw a result" (checks: performed yes, completed renderer `cant_tell`) → `couldnt_confirm`. `test_completion.js`: a full wait where only `mutationStarted` is true ends `done` with `requestOnly: true`; with a new status text it has no `requestOnly`. Near-miss in a run test: a click whose request is answered and whose page shows new text still proves `completed`; a destructive step with request-only still proves. Live: `lf-report bgonly` replies "Done, please check … couldn't confirm that step 4 finished"; `lf-report clean` still says "Done.".

### LFB-017 and LFB-018 change (one post-check after the last step)
1. `page_scripts.js:582 faultProbe`: also return
   `invalidCount` (visible `[aria-invalid="true"]` fields), `passwordBox` (a visible `input[type=password]`), and `heading` (`document.title` plus the first visible `h1`/`h2`, cleaned, ≤ 200 chars).
2. `fault_classify.js`: add a pure function and export it:
```js
/** After the plan's last acting step (or an upload) looked finished: did it land on a refusal or a sign-in page that was
 * not there before the action? `before`/`after` are faultProbe() results; null before = nothing was on screen. */
function wallAfter(before, after, { signInPath = false, landedAsRecorded = false, signsOut = false } = {}) {
  const b = before || {};
  const a = after || {};
  const old = new Set([...(b.alerts || []), ...(b.invalid || []), ...(b.fields || []).map((f) => f && f.text)].map(short));
  const fresh = [...(a.alerts || []), ...(a.invalid || []), ...(a.fields || []).map((f) => f && f.text)].map(short).filter((t) => t && !old.has(t));
  const typed = classifyFault({ alerts: fresh, mayHaveActed: true });
  // "No results found" is a normal answer to a search, never a refusal here.
  if (typed && typed.kind !== "not_found") return typed;
  if (fresh.length && (a.invalidCount || 0) > (b.invalidCount || 0)) return { kind: "validation", source: "text", evidence: fresh[0] };
  const askedToSignIn = a.passwordBox && !b.passwordBox && (signInPath || TEXT_RULES[0][1].test(String(a.heading || "")));
  if (askedToSignIn && !landedAsRecorded && !signsOut) return { kind: "auth_expired", source: "page", evidence: "the page now asks to sign in" };
  return null;
}
```
3. `human_check.js`: add `async function robotCheckShowing(page)`: true when any frame whose URL matches `HUMAN_CHECK_FRAME` (anchor or challenge) has a visible frame element; same try/catch pattern as `humanCheckBlocking`. Export it.
4. `run.js:1380-1384` (baseline capture, same `if` that opens the notebook): also store `faultBefore: await evalOn(page, pageScripts.faultProbe).catch(() => null)` and `robotBefore: await robotCheckShowing(page)` on `completion`.
5. `run.js confirmCompletedInner`: after the `"failed"` auth_expired special case (`:462`) and before `if (v.status !== "failed" ...) return v;` add, for `full && v.status !== "failed" && v.status !== "handoff"`:
```js
const after = await evalOn(page, pageScripts.faultProbe).catch(() => null);
const fb = completion.faultBefore === EVAL_TIMED_OUT ? null : completion.faultBefore;
const target = asObject(asObject(step.identity_bundle).fingerprint);
const wall = after && after !== EVAL_TIMED_OUT ? wallAfter(fb, after, {
  signInPath: SIGN_IN_PAGE_RE.test(pathOf(page.url())) && !SIGN_IN_PAGE_RE.test(pathOf(asObject(completion.baseline).url)),
  landedAsRecorded: landedAsRecorded(step, page),
  signsOut: /\b(log ?out|sign ?out)\b/i.test(`${target.inner_text || ""} ${target.aria_label || ""}`),
}) : null;
const robot = !wall && !completion.robotBefore && await robotCheckShowing(page);
if (wall || robot) {
  ctx.tracker.emit("step_fail", { si: i, fc: `fault_${robot ? "human_check" : wall.kind}` });
  const cause = Object.assign(new Error(robot ? HUMAN_CHECK_MESSAGE : faultMessage(wall)),
    { fault: true, faultKind: robot ? "human_check" : wall.kind, actionMayHaveTakenEffect: true });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}
```
   (`SIGN_IN_PAGE_RE`, `pathOf` from `login_paths.js`; `wallAfter`, `faultMessage` from `fault_classify.js`.) The recheck path (`run.js:1094`) has no `faultBefore`; `wallAfter(null, …)` then compares with nothing, which is acceptable for a re-check.

**Regression tests.**
- `runtime/test/unit/test_fault.js` (`wallAfter`): new alert + more invalid fields → validation with the alert's words (LFB-017 text "Client name is not registered."); "A record with this name already exists." → duplicate; heading "Your session has expired" + new password box → auth_expired; path `/login` + new password box → auth_expired.
  Near-miss, must return null: the same alert present before and after; "No results found" alert; "Saved successfully" in a `role=alert` with no invalid field; a new password box on a "Change password" page (heading "Change password", path `/account/password`); a password box that was already there; `landedAsRecorded: true`; `signsOut: true`.
- `runtime/test/unit/test_human_check.js`: `robotCheckShowing` true for a visible `https://www.google.com/recaptcha/api2/anchor?...` frame, false for an `about:blank` frame titled "reCAPTCHA" and for a hidden frame.
- Live (`evidence/LF-DEV/scripts/run.js`): `lf-report invalid` → fails "The app rejected what was entered: "Client name is not registered.""; `lf-report session` → fails "Your sign-in to the app ended". `lf-report dup`, `clean`, `stale`, `noop`, `progressfail` keep their current verdicts. Note: the fixture's robot page uses an `about:blank` frame, which the runtime never treats as a robot check (it identifies them by the provider's frame address, `human_check.js:9`); `lf-report captcha` will now end "Done, please check" through the LFB-019 change, and the real robot case is proven by the unit test above.

**Risk.** Medium. A last step that shows a validation-worded alert that is not a refusal would now stop; the new-since-before filter and the not_found exclusion keep this narrow. Scheduled runs whose last ordinary click only sends a request now stop as "couldn't confirm" instead of "Done" (OD-3). **Docs.** `docs/TRD.md` §9.5 GATE & VERIFY: the post-check after the last step, `requestOnly`, and "answered = no longer pending".

---

## B5 [owner for 005: OD-4] — LFB-005..011, G5 part: lists

### LFB-005, 006 — scheduled list says "All finished"
**Root cause.** `conxa-builder/python/conxa_compile/scheduled_list.py:70-83`. The journal key is the file's content (`run_list.py:358-374`), so an identical file reopens a finished journal; `Batch.step` returns `remaining 0` with `row: None` at once and the loop reports "All N rows finished" without counting what this call ran (LFB-005). `Batch.summary()` already lists `unknown` rows (started, never finished: `run_list.py:294`), but `scheduled_list.run` never reads it, and a started row is skipped by `step` (LFB-006).

**Change.**
- Count rows this call ran: `ran = 0` before the loop; inside it, `if last.get("row") is not None: ran += 1`.
- After the loop, in this order (each a `finish(...)` with `**summary`):
  1. `stopped` → unchanged (code 3).
  2. `last["unknown"]` not empty → move the file to done (step below), then `finish(1, f"Row {', '.join(map(str, last['unknown']))} in “{file.name}” may or may not have run: Conxa closed while it was running. Check it by hand; it will not be run again.")`.
  3. `ran == 0` → move to done, `finish(3, f"Every row in “{file.name}” had already run on this computer, so nothing was run again. To run it again, open it in Conxa and choose to start over.")` (OD-4).
  4. failed rows → unchanged (code 1). 5. all finished → unchanged (code 0).
  Non-zero codes already make the scheduler alert (`scheduler_daemon.js:347-357`).
- Update the module docstring's exit-code line.

### LFB-007 — half-written file run, then crash
**Root cause.** `newest_list` (`scheduled_list.py:24-28`) takes a file that may still be being written; `_move_to_done(file)` (`:80`) is outside the `try`, and `shutil.move` (`:37`) copies then fails to delete a file another program holds open, leaving it in both places.
**Change.**
- Add `_SETTLED_S = 60`. After `file = newest_list(folder)`: if `time.time() - file.stat().st_mtime < _SETTLED_S`, sleep until it is that old, then re-stat; if size or mtime changed, `finish(3, f"“{file.name}” was still being saved when the list was due, so nothing was run. It will be picked up next time.")`.
- `_move_to_done`: use `os.replace(source, done / f"{stamp} {source.name}")` (same volume, atomic; no copy left behind).
- Wrap each `_move_to_done(file)` call in `try/except OSError` → `finish(3, f"The rows ran, but “{file.name}” could not be moved to the done folder because another program has it open. Close it and move it there yourself.", **summary)`.

### LFB-008 — "Rs 4,85,000" cut to "Rs 4"
**Root cause.** `run_list.read_table` (`run_list.py:76-82`) only looks at columns that exist in the header row; extra cells are dropped.
**Change.** After `names, body = raw[0], raw[1:]`: `extra = next((n for n, r in enumerate(body, 2) if any(r[len(names):])), None)`; if found, `raise ListError(f"Row {extra} has more values than there are column names. A value with a comma in it (like 4,85,000) needs quotes around it, or save the file from Excel as CSV.")`. Trailing empty cells stay allowed.

### LFB-009 + G5 part — number reading changes amounts; "Rs 4,85,000" unreadable
**Root cause.** `run_list.normalize` (`:167-179`) deletes the thousands mark wherever it is and never checks digit groups. "Rs" makes `_NUMBER` fail, so Positioning §14's own example cannot be read.
**Change.** Replace the number branch (prototyped; 12 accepted and 8 refused cases checked):
```python
_CURRENCY = re.compile(r"^\s*(?:rs\.?|inr|₹|\$|€|£)\s*|\s*(?:rs\.?|inr|₹|\$|€|£)\s*$", re.I)
...
    if reading.get("kind") == "number":
        decimal, thousands = reading.get("decimal", "."), reading.get("thousands", "")
        text = _CURRENCY.sub("", value).strip()
        if not _NUMBER.match(text) or (thousands and thousands == decimal):
            raise ListError(f"“{value[:30]}” is not a number.")
        if thousands != " ":
            text = text.replace(" ", "")
        sign = text[0] if text[:1] in "+-" else ""
        whole, point, frac = text[len(sign):].partition(decimal)
        t = re.escape(thousands)
        # 1,234,567 or the Indian 12,34,567: a thousands mark only where a group of digits ends.
        grouped = thousands and re.fullmatch(rf"\d{{1,3}}(?:{t}\d{{3}})+|\d{{1,2}}(?:{t}\d{{2}})*{t}\d{{3}}", whole)
        if not (re.fullmatch(r"\d+", whole) or grouped) or (point and not re.fullmatch(r"\d+", frac)):
            raise ListError(f"“{value[:30]}” is not a number written this way.")
        return sign + whole.replace(thousands, "") + ("." + frac if point else "")
```

### LFB-010 — formula cells copied into the results file
**Root cause.** `run_list._write_results` (`:340`) passes only the details column through `_safe_cell`.
**Change.** `out.writerow([*(_safe_cell(row[h]) for h in headers), ...])`, and in `_safe_cell` leave a plain signed number alone: `if re.fullmatch(r"[-+][\d.,]+", text): return text` before the prefix rule.

### LFB-011 — UTF-16 file read as garbage
**Root cause.** `_raw_rows` (`:55-59`) tries UTF-8, then cp1252, which accepts any bytes.
**Change.** Before the UTF-8 attempt: `if data[:2] in (b"\xff\xfe", b"\xfe\xff"): text = data.decode("utf-16")`. After decoding: `if "\x00" in text: raise ListError("That file is not a text list Conxa can read. Save it from Excel as “CSV UTF-8”.")`.

**Regression tests.** `conxa-cloud/tests/test_scheduled_list.py` (set `scheduled_list._SETTLED_S = 0` in the `setup` fixture with `monkeypatch`):
- Same file dropped again after a finished run → exit 3, message "already run", `call.seen == []`, file in `done`.
- Row 2 left `started` in the journal (simulate: open the batch, write `{"2": {"state": "started"}}`, save) → next run executes row 3 only, exit 1, message names row 2, row 2 never run.
- `_SETTLED_S = 60` and a file just written → nothing run, exit 3 "still being saved" (patch `time.sleep` to a no-op that bumps the file's mtime to simulate a writer).
- `_move_to_done` raising `PermissionError` (monkeypatch `os.replace`) → exit 3 with the "could not be moved" message, no exception.
- Near-miss: existing tests unchanged (new file runs and moves; empty folder exit 0 "No new list"; outage stops; restart never repeats a row).
`conxa-cloud/tests/test_run_list.py`:
- `read_table` refuses `Client,Amount\nAcme,Rs 4,85,000`; accepts `Client,Amount\nAcme,"Rs 4,85,000"` and `Client,Amount,\nAcme,5,` (trailing empty).
- `normalize` refused: `1,5`, `12,50`, `1.234,56` with reading `. ,`; `1.5` with reading `, .`; `1,2,3`. Accepted: `Rs 4,85,000` → `485000`; `₹1,49,999.50` → `149999.50`; `12,34,567` → `1234567`; `-1,000` → `-1000`; `1 234,5` (decimal `,`, thousands space) → `1234.5`; every existing parametrised case unchanged.
- Results file: an input cell `=HYPERLINK("http://evil","x")` is written as `'=HYPERLINK(...)`; `@SUM(1)` prefixed; `-500` and `+91` written unchanged.
- A UTF-16 LE tab file (`"Client\tAmount\nAcme\t5\n".encode("utf-16")`) reads as `["Client","Amount"]`; a file with NUL bytes and no BOM is refused.

**Risk.** Low. Lists that were silently cut or misread now stop before the first row with the row number. **Docs.** `docs/TRD.md` §4.8 (scheduled lists: exit codes and the settled-file wait); `docs/App-Flow.md` list flow: the three new plain messages.

---

## B6 — LFB-022, 026, 028, 030: runtime

### LFB-022 — an error web page counts as the downloaded file
**Root cause.** `runtime/app/handlers.js:1114-1173 download_observed` rejects only cancelled/interrupted/empty/timeout saves.
**Change.** After `if (!entry || !entry.path) noDownload(...)`: read the first 512 bytes (`fs.openSync`/`readSync`, close in `finally`); when the saved name does not end in `.html`/`.htm` and the head (BOM and leading whitespace removed, lower-cased) starts with `<!doctype html` or `<html`, call `noDownload("the website sent a web page instead of the file (it may say the sign-in ran out)")`. Require `fs` at the top if it is not already.
**Tests.** `runtime/test/unit/test_download_race.js` (or a new case in `test_download_naming.js`): a queue entry whose file holds `<!doctype html><h1>Error 500</h1>` named `statement.csv` → `fileNotDownloaded`. Near-miss: the same bytes saved as `report.html` pass; a CSV starting `Client,Amount` passes; an XML file starting `<?xml` passes. Live: `lf-dl html` fails, `lf-dl ok` passes.
**Not fixed (add to `TODO.md`).** A download link answering 404 waits the full 120 s (`R-lf-dl-404.txt`).

### LFB-026 — a late overwrite before the send is not seen
**Root cause, two parts.** (1) `compiler/build.py:2009-2025 _sends_form` does not count the plan's last ordinary click as a send, so `recheck_typed` is never set for it (`mark_typed_rechecks`, `:2035-2060`) and `run.js:2048 checkTypedBoxes` never runs before it. (2) Even when it runs, `page_scripts.js:1250 typedBoxHolds` counts the box as unchanged when it equals what `noteTypedBox` saw, and `noteTypedBox` is called only after the step's verify and completion gate (`run.js:1443`, `:1565`), by which time a 50 ms rewrite has already happened.
**Change.**
- `build.py mark_typed_rechecks`: compute `last_press = max((i for i, s in enumerate(steps) if _step_action_name(s) in {"click", "dblclick", "keyboard_shortcut"}), default=-1)` and treat `i == last_press` as a send (`if not (_sends_form(steps, i) or i == last_press): continue`). Update the docstring.
- `run.js`: in the main path move `await noteTypedBox(ctx, state, step, page);` from after `proveStep` (`:1443`) to directly after `await executeStep(page, step, state.inputs, io);` (`:1426`); same in the settle-retry action path (`:1559` → after the `executeStep` at `:1557`). Leave `:1548` and `:1660` where they are (no fresh typing there before them).
**Tests.** `conxa-cloud/tests/` (the file that covers `mark_typed_rechecks`; grep `recheck_typed`): a plan "type client, click Show report" with no effect gets `recheck_typed == [type step key]` on the click. Near-miss: a box picked from a suggestion list still left out; a click on another page still stops the walk. `runtime/test/unit/test_typed_box_and_native_box.js`: the note is taken before a delayed rewrite (simulate: note, then `b.value = "Someone Else"`, then `typedBoxHolds(b, "Bharat Traders")` → `different`); the phone-format case `(555) 123-4567` stays `same`. Live: `lf-report autocorrect` fails "The box no longer holds what was typed … The form was not sent"; `lf-report mask` and `prefill` still pass.

### LFB-028 — every run warns "may have been redesigned"
**Root cause.** `server.js:2066` no longer loads the start page when step 1 is `navigate` (every new pack), but `run.js:2711-2731` runs the drift gate before any step, on a blank page.
**Change.** In `runPlan`, wrap the drift block in a local `async function driftGate(page) { ... }` (body unchanged, `startPage` → `page`). Then:
```js
const driftAfterFirst = startFrom === 0 && steps[0] && steps[0].type === "navigate";
if (!driftAfterFirst) await driftGate(startPage);
```
   and in the step loop (`run.js:2808`), right after `await raceCancel(executeOneStep(ctx, state, steps, i), ctx.cancelCheck);`: `if (i === 0 && driftAfterFirst) await driftGate(state.prevPage || startPage);` (keep the existing `startFrom === 0` and landmark-presence conditions inside `driftGate`).
**Tests.** `runtime/test/unit/test_drift.js` or a `runPlan` test with a mock: plan `[navigate, click]` with landmarks present only after the navigate → no warning, no `drift_detected`. Near-miss: a plan whose first step is not `navigate` still checks before step 1; a page really missing both landmarks after the navigate still warns. Live: `lf-report clean` has no "redesigned" warning.

### LFB-030 — "Something unexpected went wrong"
**Root cause.** `runtime/app/errors.js:35-51 plainCause` maps only Playwright texts; the runtime's own stops carry flags (`resolveMiss`, `ambiguous`, `tabNotFound`, `entityNotFound`, `frameNotFound`, `verifyFail`) that it never reads. The failure type is already recorded (`failure_response.js:53 failureKind` → `evidence.json`); only the sentence is wrong.
**Change.** In `plainCause`, after the dialog branch and before the `PATTERNS` loop:
```js
const BY_FLAG = [
  ["resolveMiss", "The button or box this step uses is not on the page. The website may have changed."],
  ["ambiguous", "More than one thing on the page looks like what this step uses, so nothing was clicked."],
  ["tabNotFound", "The tab or window this step works in was not open. A pop-up may have been blocked or closed."],
  ["entityNotFound", "The row this step works on is not on the page."],
  ["frameNotFound", "The part of the page this step works in did not load."],
];
for (const [flag, summary] of BY_FLAG) if (err && err[flag]) return { summary, detail };
```
   Add to `PATTERNS` (before the generic ones): `[/Verification failed: value_equals/i, "The box did not keep what was typed. It may take fewer characters, or the page changed it."]`, `[/Verification failed/i, "The step ran, but the page did not show what it should afterwards."]`, `[/Element is disabled/i, "The button stayed greyed out, so it could not be pressed."]`.
   `server.js:1179`: `Skill ${run.skill} is missing required input(s): … Call get_skill_inputs first.` → `This workflow needs: ${missingInputs.join(", ")}. Fill them in and run it again.`
**Tests.** `runtime/test/unit/test_failure_response.js` (or a new `test_errors.js`): each flag gives its sentence and keeps `detail` = the raw first line; an `err.fault` still returns its own message; an unknown error still says "Something unexpected went wrong." Live: `lf-report gone|twins|disabled|maxlen`, `lf-row drop`, `lf-tabs nopopup` no longer say "unexpected".
**Not changed.** The engine's reply keeps "Recovery ceiling Tier 2" and the step intent after the sentence (`failure_response.js:608-611`): it is the log/agent text; the app's card is built from `evidence.json` (`TRD` line ~1473). Check the app card when Studio runs are unblocked.

**Risk (B6).** Low. **Docs.** `docs/TRD.md` §9.7 (drift gate runs after the first navigate), §9.4/Downloads (web page is not a file).

---

## B7 — LFB-024, 025: AI-fix guard

**Root cause.** LFB-024: `conxa-builder/python/conxa_compile/compiler/ai_fix.py:47-76 steps_from_actions` never sets `destructive`; `conxa-cloud/backend/app/services/ai_fix_guard.py:40-44` refuses adding the flag but not dropping it, and accepts any other key on a step (`policy`, `url`, `on_missing`). LFB-025: `backend/app/api/ai_fix_routes.py:90-107` checks `fixed.get("steps")` but stores the submitted bytes `fixed_raw`, so a different container shape (a dict around a list-shaped live file, or extra top-level keys) is released and breaks every computer. This also contradicts the invariant "the cloud rebuilds it from the live snapshot".

**Change.**
1. `ai_fix_guard.check`: return the replacement list (`inside`) instead of its length, and add:
```python
_FIX_KEYS = frozenset({"type", "tab", "origin", "target", "identity_bundle", "intent", "value", "input_binding", "destructive"})
...
    replaced_irreversible = any(isinstance(s, dict) and s.get("destructive") is True for s in live[first:last + 1])
    for step in inside:
        ...existing type check...
        if set(step) - _FIX_KEYS:
            raise AiFixRefused("ai_fix_step_field_not_allowed")
    if replaced_irreversible and not any(s.get("destructive") is True for s in inside):
        raise AiFixRefused("ai_fix_drops_irreversible_step")
    return inside
```
2. `ai_fix_routes.post_ai_fix`: refuse a different shape, then build the stored file from the live one:
```python
if type(fixed) is not type(live) or (isinstance(live, dict) and {k: v for k, v in fixed.items() if k != "steps"} != {k: v for k, v in live.items() if k != "steps"}):
    -> add_audit_event(... "ai_fix_refused", reason "ai_fix_changed_outside_steps"), HTTPException(422, "ai_fix_changed_outside_steps")
inside = check(live_steps, fixed_steps, body.first_step, body.last_step)   # in the existing try
rebuilt_steps = [*live_steps[:body.first_step], *inside, *live_steps[body.last_step + 1:]]
rebuilt = {**live, "steps": rebuilt_steps} if isinstance(live, dict) else rebuilt_steps
files = {**live_files, path: json.dumps(rebuilt, ensure_ascii=False).encode("utf-8")}
n_new = len(inside)
```
3. `ai_fix.steps_from_actions(actions, run_inputs=None, *, intent_prefix="", replaces_irreversible=False)`: when true, set `step["destructive"] = True` on every `click` step. `handlers/my_workflows.py:338`: pass `replaces_irreversible=any(isinstance(s, dict) and s.get("destructive") is True for s in steps[first:last + 1])` (compute `steps` before building `new`).
**Tests.** `conxa-cloud/tests/test_ai_fixes.py`: dropping the flag → 422 `ai_fix_drops_irreversible_step`; a click with `policy`/`url`/`on_missing` → 422 `ai_fix_step_field_not_allowed`; a dict-wrapped fix for a list-shaped live file → 422 `ai_fix_changed_outside_steps`; a dict live file with an extra top-level key in the fix → 422; the stored released `execution.json` equals the live document with only the declared steps replaced (byte content parsed back). Near-miss: the existing accepted fix still accepted and released by the admin; a fix that keeps the irreversible flag is accepted. `test_ai_fix_steps.py`: `replaces_irreversible=True` marks the click destructive, leaves `fill` unmarked; default unchanged.
**Risk.** Low. **Docs.** `docs/Security.md` SG-33 (stored file is rebuilt from the live one; flag and key rules); `docs/Backend-Schema.md` ai-fix error codes.

---

## B8 — LFB-012, 013, 014

### LFB-012 — date/number rules accept impossible dates and change amounts (not wired yet)
**Root cause.** `runtime/app/site_rules.js:16-23 parseDate` and `:46-47 formatDate` check only `1..12`/`1..31`; `:65-72 formatNumber` strips every comma (`"1.234,56"` → 1.23456), rounds away digits (`toFixed`), reads `""` as 0, and groups only in threes.
**Change.**
- Add `const realDate = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };` Return `null` from `parseDate` and `formatDate` when it is false (replace the range check at `:47`).
- `numberShape`: add `indian: /\d,\d\d,\d{3}(?!\d)/.test(t)`.
- `formatNumber`: accept only a JS number or a string matching `/^-?\d+(\.\d+)?$/` (else `null`); return `null` when the value has more non-zero decimals than `shape.places` (`String(value).split(".")[1]` trimmed of trailing zeros is longer than `places`); for `shape.indian`, group as `const last3 = whole.slice(-3), rest = whole.slice(0, -3); grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, sep) + sep + last3 : last3;`.
**Tests.** `runtime/test/fixtures/site_rules_cases.json` (+ `test_site_rules.js` if a new key is added): `parseDate("31/02/2026")` → null, `"29/02/2027"` → null, `"29/02/2028"` → `[2028,2,29]`; `formatNumber("1.234,56", …)` → null; `1499.5` into `places 0` → null; `""` → null; `485000` with shape of `"4,85,000"` → `"4,85,000"`; near-miss `485000` with shape `"485,000.00"` → `"485,000.00"`, `1234.5` with `"1.234,50"` shape → `"1.234,50"`.

### LFB-013 — row across pages stops at the first match (not wired yet)
**Root cause.** `site_rules.js:85` returns at the first page holding a match, so a copy on a later page is never seen.
**Change.** Delete line 85. Change the "no next page" line to `if (!(await goNext())) return found || { kind: "absent", pages: page };`. Update the doc comment: the function reads every page up to the bound; when it is wired, the caller must go back to `found.page` before acting, and a bound reached with a match returns `unknown`.
**Tests.** fixture/`test_site_rules.js`: `[T] [b] [T]` → ambiguous; `[a] [b] [T]` → found page 3; `[T] [b]` (no more pages) → found page 1; more pages than the bound with one match → unknown.

### LFB-014 — "31 February" accepted
**Root cause.** `runtime/app/scheduler_store.js:62-64 _validate` and `:208 update` only parse the expression; `run_chat.py:61-62 valid_cron` checks characters, not fields, so `- - - - -` reaches the Confirm card.
**Change.**
- `scheduler_store.js`: `const { parseCron, nextAfter } = require("./cron_lite");` and one helper used in both places:
```js
function _checkCron(cron) {
  const parsed = parseCron(cron); // throws with a clear message when unparseable
  if (!nextAfter(parsed, new Date())) throw new Error("This schedule never comes round: that day does not exist (for example 31 February). Pick another day.");
}
```
- `run_chat.valid_cron`: check each field against its range, same grammar as `cron_lite.js:40-73` (`*`, `n`, `a-b`, `/step`, lists; minute 0-59, hour 0-23, day 1-31, month 1-12, weekday 0-7). Both callers (`run_chat.py:93`, `handlers/my_workflows.py:153`) gain it.
**Tests.** `runtime/test/unit/test_scheduler_store.js`: create with `0 9 31 2 *` and `0 0 30 2 *` → throws the plain message; update to it → throws; near-miss `0 9 29 2 *` (leap day) and `0 9 31 * *` accepted. `conxa-cloud/tests/test_run_chat.py` (or where `valid_cron` is tested): `- - - - -`, `99 99 99 99 99`, `0 24 * * *`, `*/0 * * * *` → False; `0 9 * * 1-5`, `*/15 * * * *`, `0 9 1,15 * *` → True.

**Risk.** Low (B8). **Docs.** None for 012/013 (unwired). 014: none (validation).

---

## B9 — LFB-027, 029

### LFB-027 — "video_unavailable" forever, no buttons
**Root cause.** `conxa-builder/python/services/video_analysis_client.py:156-157` retries every 503, including the cloud's `503 video_unavailable` that means "the video service is not set up here" (`conxa-cloud/backend/app/api/video_routes.py:44-45`). The retry reason (the raw detail) is shown as the card text (`handlers/understand_flow.py:146-155`), the card in state `watching` has no actions, and the outer loop (`:170-190`) keeps retrying for 24 h. The plain words and the Retry / Record again actions already exist on the failed path (`understand_flow.py:195-197, 259-275`).
**Change.**
- `video_analysis_client._call`: before the retry check, `if exc.code == 503 and detail == "video_unavailable": raise VideoBlocked(detail) from exc`.
- `understand_flow.on_wait`: show a plain reason, never the raw one: `reason="Waiting for the video service to answer. Trying again."` (the raw reason may still go to the log).
**Tests.** The video client test file (grep `VideoAnalysisClient` under `conxa-cloud/tests` or `conxa-builder/python`): a 503 with `{"detail":"video_unavailable"}` raises `VideoBlocked("video_unavailable")` on the first call; near-miss: a 503 with any other detail, 502 and 504 are still retried. An understand-flow test: a `VideoBlocked("video_unavailable")` ends with a failed card reading "The video service isn’t set up on this server yet." with actions `retry_video`, `re_record`.

### LFB-029 — old product words
**Root cause.** Visible strings never renamed in the one-app change.
**Change (visible text only; leave identifiers and code comments).**
- `conxa-builder/electron/renderer/src/pages/PublishPage.tsx`: `"Publish Skill Package"` (188, 202, 214) → `"Publish"`; `'Failed to load the skill package'` (205) → `'This workflow could not be loaded.'`; line 218 text → `'Send a new version of this workflow to your admin to release.'`; `No skill package built yet` (229) → `Nothing ready to publish yet`; `Skills` (240) → `Workflows`; `Each skill releases on its own.` (281) → `Each workflow is released on its own.`; the folder path line (294) moves behind a "Details" disclosure (do not delete it: depth is opt-in); lines 491-492 → `… is waiting for your admin to approve it.`
- `components/tour/PracticePublishPage.tsx:29` → `"Publish"`.
- `conxa-cloud/frontend/src`: `OpenInStudioButton.tsx:94` "Open in Build Studio" → "Open in Conxa"; `SkillPackagesPage.tsx:78, 206, 239, 242, 250` → "Conxa" / "Open Conxa" / "Download Conxa"; `BillingPage.tsx:92` → "People who build workflows in Conxa"; `SettingsPage.tsx:167` → "Computers", `:171` → "Computers appear here the first time Conxa signs in on them."; `GroupPage.tsx:62`, `dashboard/ImpactPage.tsx:53` → "Conxa".
**Tests.** `cd conxa-cloud/frontend && npm run lint && npm run build`; renderer type-check/build. A grep check: no `Build Studio` or `Skill Package` in visible JSX text under these two folders.
**Docs.** `docs/UI-UX-Brief.md` (Publish screen title and the Details layer); renderer `PRODUCT.md` line 17 wording.

---

## Gaps: decide now or keep in TODO

| Gap | Decision | Why |
|---|---|---|
| G1 cookie rule not wired | **Implement now** (B2) | Positioning §7 rule list and the product rule "never answer on anyone's behalf"; small |
| G5 "Rs 4,85,000" unreadable | **Implement the code part now** (B5: currency marks and Indian grouping in the confirmed reading). The AI conversion of other unconvertible values stays in `TODO.md` (LF-8 "Left") | Positioning §14 uses this exact value as its example; the code part is 6 lines |
| G2 wire date/number, row-across-pages, page-ready, download rules | Keep (LF-9). Fix LFB-012/013 first (B8) so they are correct when wired | Large; each needs live fixture runs |
| G3 failure choice, consent card, record again, ask on tied element | Keep (LF-6) | XL, owner-level design |
| G4 50-workflow set and nightly scoreboard | Keep (LF-9) | Needs machines and recordings |
| G6 idle memory | Keep (LF-10) | Needs a packaged build to measure |
| G7 Mac, second computer | Keep (LF-1, LF-3) | Needs hardware |
| G8 no dev path when the video service is missing | Keep as a test-lane note, no product change; add to `TODO.md` with the recipe below | The product behaviour is fixed by LFB-027; a dev bypass in product code is not needed |

Add to `TODO.md` (new open work found here): non-Latin popup signatures in `fork.js`/`outcome_fork.py` (B1 note); 404 download link waits 120 s (B6 note); say in the run result when a cookie notice was declined (B2); G8 recipe.

---

## Retest blockers

### Video service answering 503 — environment, plus a product bug
- **Environment.** `scripts/e2e-up.ps1:25` starts the backend with `SKILL_ALLOW_NO_PROVIDERS=1`. `/api/v1/video/analyze` answers `503 video_unavailable` whenever the backend has no TwelveLabs key or video model (`video_routes.py:44-45`, `services/twelvelabs.py:111-112`). That is the expected answer in a lane started without providers; nothing is broken in the cloud.
- **Product.** The app retried that answer for 24 h and showed the raw code with no buttons. That is LFB-027 (B9).
- **Unblock without secrets, production or payments.** The app already skips the upload when the session has a cached analysis for the prepared video (`conxa_compile/video/track_a.py:24-28`, cache file from `video/signals.py:57-75`). For a dev recording, write an empty analysis into that cache with a scratch script, then let the app's next retry (or Retry, after B9) pick it up:
```python
# scratch: seed_video_cache.py <session_dir> [--blur]   (run with conxa-builder/python and packages/conxa-core on sys.path)
import sys
from pathlib import Path
from conxa_compile.video.prepare import prepare_video
from conxa_compile.video.signals import write_cache
session = Path(sys.argv[1])
prepared = prepare_video(session, blur_all="--blur" in sys.argv)
write_cache(session, prepared.fingerprint, {"segments": [], "duration_s": prepared.duration_ms / 1000})
print("cached", prepared.fingerprint)
```
  `<session_dir>` is the recording's session folder under the dev Studio home (`%USERPROFILE%\.conxa-build-studio-dev\…\sessions\<session_id>`). Use `--blur` only if the dev workspace has "blur every typed value" on; if the card still waits after the next try, run it with the other setting. The compile then continues with no video rows, the same path a practice demo takes. Unverified: whether the dev LLM proxy (also started without providers) answers the understanding and second-opinion calls. If it errors, the understanding falls back ("I couldn't work out the details…") and the build should still finish, as the tester's no-model engine compiles did; if the build stops, keep AI-dependent cases (S4, V7) Blocked under tester rule T6 and run W1–W6 from packs built with `evidence/LF-DEV/scripts/rec.py`.

### My workflows empty for the dev user — environment (nothing released), not a product bug
- My workflows lists only packs synced to this computer (`computer_runtime.py:229-249 installed_workflows`), and a pack is synced only after the admin releases it to the person's group (invariant "Nothing is released without the admin"). In this lane nothing could be compiled (video blocker), so nothing was released; the empty page with "Nothing has been shared with you yet" is the correct answer.
- With auth skipped, the local backend treats a request with no auth as the local owner (`services/saas.py:348-356`, role `owner`), who may approve and release. Unblock: after a compile (video unblock above), submit from Publish, then release on the local backend only: `POST http://127.0.0.1:8000/api/v1/workflows/v2/releases/<version>/release?skill_slug=<slug>` with no `X-Conxa-Client` header (a client token is never admin). Check with `GET http://127.0.0.1:8000/api/v1/approvals` first. Then press Refresh in My workflows. This needs no secret, touches no production service and costs nothing. Unverified: whether a group approval (`POST /api/v1/approvals/groups/{group_id}`) is also needed for the dev group; check the approvals answer.

---

## Owner decisions

**Answered by the owner, 2026-12-06 (these override the recommendations and B2 text below where they differ):**
- OD-1: **accept cookies only.** A cookie banner may still be accepted. Terms of service and every other agreement are never accepted. "Close account" style buttons are never pressed.
- OD-2: shared word only (as recommended).
- OD-3: "couldn't confirm" (as recommended).
- OD-4: do not run again, alert (as recommended).

None of these changes a `CLAUDE.md` invariant. They change behaviour the owner set earlier or that users will notice.

**OD-1 (LFB-015): May a run decline a cookie banner?** The old Tier A rule (EXEC-5, `dismiss_patterns.js` header and its test) says "never decline, a legal choice the customer must make; press Accept". The local-first rule (`site_rules.js`, LF-9) says "never Accept; decline or close". Pressing "Accept terms" is answering a consequential question, which the product rules forbid either way.
Recommendation: never press Accept/Agree/Allow; press Reject or Close on a cookie or privacy notice (no consent is the state the site is in before anyone answers); a banner that offers only Accept stops the run as "something is covering the page". Cookie banners stay outside "decision popup" (as `fork.js` CONSENT_RE already treats them), so the popup invariant is untouched.

**OD-2 (LFB-021): How far may a renamed button heal on its own?** EXEC-28 heals a button whose name changed completely ("Go" → "Dispatch", "Show details" → "View breakdown") if it sits under the same heading. The same rule clicked "Close my account".
Recommendation: heal only when the new name keeps a word of the old one, and never onto a name that reads as a step that cannot be undone. Two existing tests change from "heals" to "stops". This trades some heal rate for a zero wrong-action rate (Positioning §9).

**OD-3 (LFB-019): Is a data request alone proof that an ordinary last click finished?** Today it is. The owner decision of 2026-11-29 changed only the "quiet screen" reading for steps that cannot be undone.
Recommendation: for an ordinary step with no checks of its own, a request with nothing visible on the page is "couldn't confirm": "Done, please check" when someone is watching, a stop and alert when scheduled. Steps that cannot be undone and steps with their own checks keep today's reading.

**OD-4 (LFB-005): Should an identical list dropped again into a scheduled folder run again?** Rows are never run twice by design; a weekly list with exactly the same rows is then never run.
Recommendation: do not run it again automatically; alert in plain words ("every row had already run") and let the person start it over from the app, which already offers a restart. Identical content is far more often a duplicate drop than a deliberate repeat.

---

## Not a real bug, or narrower than logged

- **LFB-018, robot-check half:** the fixture's "robot check" is an `about:blank` frame titled "reCAPTCHA". The runtime identifies robot checks only by the provider's frame address (`human_check.js:9`), so this fixture would not be recognised anywhere, before or after a step. The real gap (nothing looks after the last step) is fixed in B4 and proven with a unit test using a provider address.
- **LFB-012, LFB-013:** real defects, but in pure functions no run calls yet (LF-9). No user is affected today.
- **LFB-024:** the half that builds fixes is not wired (LF-6). The cloud half (the guard) is a real hole and is fixed in B7.
- **LFB-019, LFB-017:** the tester notes the packs were compiled with no model. That does not change the result: a click like "Show report" gets no effect block in a normal compile either (`effects.py:78-107`), so the same false "Done" happens with a model.
- All other logged bugs are real as described.
