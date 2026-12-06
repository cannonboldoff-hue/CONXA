# Local-first dev test: fix plan, round 2 (2026-12-06)

Input: [`09-LOCAL-FIRST-DEV-BUGS.md`](09-LOCAL-FIRST-DEV-BUGS.md), round-2 bugs LFB-031..035 and the failing coverage cases A11, B6, B9, B10. Evidence: [`evidence/LF-DEV/r2/`](evidence/LF-DEV/r2/). Branch `local-first`, HEAD `04ba542e` (round-1 fixes committed in `364c4bad`). Style follows [`10-LOCAL-FIRST-DEV-FIX-PLAN.md`](10-LOCAL-FIRST-DEV-FIX-PLAN.md).
Status: investigation only. No product code was changed. Line numbers are at `04ba542e`.

How to use this plan:
- Do the batches in order. Each batch touches its own files and can be committed and tested on its own.
- Write the regression tests first and watch them fail, then change the code.
- "Near-miss" tests are cases that must keep working. They stop a fix from making runs refuse ordinary pages.
- After each batch: `cd runtime && npm test` (it runs `check_app_layer_files.js` first) and, for Python changes, `cd conxa-cloud && pytest -q tests`. Add a `FIX.md` entry per `CLAUDE.md`.
- **[owner]** marks a batch with a behaviour choice the owner should confirm. The plan gives the recommended answer so the batch can be built once the owner agrees.

Coverage cases: B6, B9, B10 are all LFB-031 (no separate bug). A11 is LFB-032 (plus a timing race, see R2-B1). No new bug is "not real"; one part of LFB-035 (the legal screen) is not ours to reword (see R2-B4).

Reproduced during this investigation:
- **LFB-031**: the tester's `r2/scripts/pc.js` against the current `choice.js` gives the logged picks; against the prototype below it gives no pick in every case. The prototype passes all 33 tests in `test_choice.js`, `test_choice_near_match.js`, `test_pick_memory.js` and all 100 with the `test_fork*.js` files added (scratch copy loaded through a `require` redirect; no file in the repo touched).
- **LFB-032**: a pure resolver simulation with the shipped pack's fingerprint (`scratchpad/s/packs/lf-inf`, step 4) and 20 live buttons "Pick item 1..20" picks "Pick item 2" (score 0.62, margin 0.18; live log 0.6 / 0.19). With the prototype below: no pick. With 30 buttons (27 present): "Pick item 27" (0.89). The prototype resolver passes the full runtime unit suite (1594/1594).
- **LFB-032 compile side**: `generate_deterministic_signals` on the recorded event with no snapshot gives `internal:role=button[name="Pick item"]` (number dropped). The tester's harness (`rec.py`) recorded snapshots under the default data folder and compiled with `settings.data_dir` patched to a temp folder, so the compile found no snapshot (`tmp*/sessions/lf-inf/blobs` is empty). With a snapshot and its accessibility tree the compiler keeps the number (`identity_bundle.py:166-175`). So the dropped number is partly a harness artifact, but it also happens in the product whenever a step has no snapshot; the runtime must be safe either way.
- **LFB-033**: read from the evidence: every "couldn't confirm" clean run has `{"rung":"accepted","witness":"renderer","answer":"yes"}` (its own recorded check saw the result) or a result written into a plain `<p>`; `bgonly`, `captcha`, `noop` have `"answer":"no"`. Not rerun live.
- **LFB-034**: confirmed by reading: `scripts/e2e-up.ps1:22-24` starts the backend without `SKILL_API_BASE_URL`; `config.py:57-59` loads `.env` before `.env.<env>` with `override=False`, so a value in `.env` always wins (the opposite of its own docstring). `.env` itself was not read (secrets).
- **LFB-035**: grep (below).

---

## Batch list

| Batch | Bugs | Why this order |
|---|---|---|
| R2-B1 | LFB-032 (A11) | S0: a click on a different item. `runtime/app/resolver.js` only |
| R2-B2 **[owner]** | LFB-031 (B6, B9, B10) | S1: a different option picked, also before a step that cannot be undone. `runtime/app/choice.js` only |
| R2-B3 | LFB-033 | S2 (S1 for scheduled runs: a clean run stops and alerts). `runtime/app/run.js` |
| R2-B4 **[owner for legal]** | LFB-034, LFB-035, LFB-014 card | S2/S3 dev scripts and wording |

---

## R2-B1 — LFB-032: a click on "Pick item 2" for "Pick item 27"

**Not the intentional behaviour.** The landmark/rename heal (`resolution.js::landmarkFingerprint`, OD-2) did not run: the recovery log has one `resolve` event, `outcome: "found"`, on the primary path, and no `_landmark_recovery`. "Prefix" behaviour that is intentional is only the choice matcher's rung 3 ("M" picks "Male"), which is not used for elements.

**Root cause (two layers).**
1. **Runtime, the real fault: `runtime/app/resolver.js:126-134` `textCredit`.** A live name contained in the recorded one, or the reverse, earns `CONTAINED_CREDIT` (0.4) by a plain substring test (`l.includes(r) || r.includes(l)`, line 133). "pick item 27".includes("pick item 2") is true, so among the 20 buttons found by the number-less role signal, "Pick item 2" alone got name and text credit: score 0.6 against 0.41 for every other button, margin 0.19 over the 0.15 gate, so the resolver clicked it. The substring cut through the number "27". The same flaw makes "Page 1" a part of "Page 12", "Invoice 10" part of "Invoice 105", and the reverse ("Pick item 270" contains "Pick item 27").
2. **Compile, the trigger: `conxa-builder/python/conxa_compile/compiler/identity_bundle.py:80-85, 166-175`** strips a trailing number from a role name (`strip_volatile_count`, meant for live counts like "Inbox (274)") unless the saved page shows that the number is what tells the element apart. With no snapshot (`dom_html` or `a11y_tree` missing; `selector_filters.py:453-454` counts a role selector as 1 without the tree), it always strips. That is the right default for counts and is not changed here: once layer 1 is fixed, a number-less role signal is harmless, because the scorer then compares the full recorded name.

A second, smaller fault in the same function surfaces once layer 1 is fixed: among look-alikes, a live element whose name is the recorded name with its number dropped ("Pick item" for "Pick item 27") still earns contained credit and would win over "Pick item 1..20". And when every candidate scores below the confidence threshold, the resolver calls it **ambiguous** (`resolver.js:296`), which `locators.js:84` throws at once, without the short wait a **miss** gets. On the A11 page the 3 recorded scrolls are replayed in 10 ms, the first one starts a 600 ms load (items 21-30), and the click looked before the load finished (20 matches). "None of these is the recorded element" is a miss, not a choice between look-alikes.

**Change (one file, `runtime/app/resolver.js`).** Prototyped in scratch; full runtime unit suite passes (see "Reproduced").

1. Replace line 133 and add two helpers below `textCredit`:
```js
function textCredit(recorded, live, keepNumbers) {
  ...unchanged down to the COUNT_ECHO check...
  if (containedWhole(l, r)) return CONTAINED_CREDIT;
  // Among look-alikes, a live name that drops a number of the recorded one is another item ("Pick item" for "Pick item 27").
  return containedWhole(r, l) && !(keepNumbers && droppedNumber(r, l)) ? CONTAINED_CREDIT : 0;
}

// LFB-032: a name contained in another counts only where it does not cut a number in two: "Pick item 2" is not part of
// "Pick item 27", "Page 1" not part of "Page 12".
function containedWhole(longer, shorter) {
  const digit = (c) => !!c && /\p{N}/u.test(c);
  for (let i = longer.indexOf(shorter); i !== -1; i = longer.indexOf(shorter, i + 1)) {
    const cutsBefore = digit(longer[i - 1]) && digit(shorter[0]);
    const cutsAfter = digit(longer[i + shorter.length]) && digit(shorter[shorter.length - 1]);
    if (!cutsBefore && !cutsAfter) return true;
  }
  return false;
}
const numberWords = (s) => s.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => /\p{N}/u.test(w));
function droppedNumber(recorded, live) {
  const have = new Set(numberWords(live));
  return numberWords(recorded).some((w) => !have.has(w));
}
```
   Letters-only containment is unchanged (CJK names without spaces, "File upload" inside "File upload Alt+C then U", "Java" vs "JavaScript" all score as today).
2. `scoreCandidate(node, fingerprint, keepNumbers)` (line 148): pass `keepNumbers` to the two name/text calls (lines 167 and 171). Leave the `label_text` call (line 201) as it is. `drift.js` and `resolution.js:603-606, 627` keep calling it with two arguments (unchanged behaviour there).
3. In `resolve()`: `const score = (c, many) => scoreCandidate(c, strict ? withoutLostIds(fingerprint || {}, c) : fingerprint, many);` (line 247) and `s: score(c, true)` in the multi-match map (line 285). Only a choice between several candidates applies the number rule, so a single "Inbox" whose recorded name was "Inbox 3" (unread count gone to zero) still resolves as today.
4. Just before `sawAmbiguous = true;` (line 296):
```js
    // None of them looks like the recorded element: that is a miss, not a choice between look-alikes (LFB-032).
    if (scored[0].s < confidenceThreshold) continue;
```
   Effect: below-threshold ties become a miss, so `withLocator` keeps looking within the action budget (the lazily loaded item 27 is found once it arrives), BUILD-30's virtual scroll gets its pass, and the stop message is the plain "not on the page" one (`errors.js` `not_found`) instead of "several look the same". Real ties (two "Edit" buttons that both match the recording) still score at or above the threshold and stay ambiguous.

**Regression tests** (new file `runtime/test/unit/test_resolver_numbers.js`, pure, mock roots like `test_resolver_exact_beats_contained.js`; fingerprint = the lf-inf step 4 fingerprint: `{role:"button", tag:"button", inner_text:"Pick item 27", input_type:"button", anchor_phrases:["Endless list"], section_heading:"Endless list"}`, signal `internal:role=button[name="Pick item"]`):
- 20 buttons "Pick item 1".."Pick item 20": `resolve` returns no node and is **not** `ambiguous` (a miss). (Fails today: picks "Pick item 2".)
- 30 buttons: picks "Pick item 27", margin at least 0.15.
- 20 buttons plus a bare "Pick item": no node.
- `scoreCandidate` of "Pick item 2" equals that of "Pick item 3" for this fingerprint.
- "Page 1" never stands in for recorded "Page 12", and "Invoice 105" never for "Invoice 10" (multi-match).
Near-miss (must keep passing):
- All of `test_resolver_exact_beats_contained.js` unchanged (Java/JavaScript, "File upload Alt+C then U", "Pull requests 58 (58)" vs "61 (61)" and vs "Pull requests", Page 2 vs Page 3, twins by section).
- Single candidate "Inbox" for recorded "Inbox 3": score at or above 0.5 (count gone; single-match path).
- Two "Edit" buttons that both agree with the fingerprint: still `ambiguous` (score at or above threshold).
- A CJK name without spaces contained in a longer one still gets `CONTAINED_CREDIT`.

**Live check.** Rebuild packs (`r2/scripts/rec.py lf-inf`), then `run.js lf-inf clean` and `inf2.js` (no scrolls). Expected: `clean` clicks item 27 (page log `inf:picked:27`) or, if the load never comes, stops with the plain "not on the page" sentence; `noscroll` stops with that sentence, never `inf:picked:2`. Both must have no `inf:picked:` line other than 27. Also rerun `lf-report reid|renamed|twins|other` (no change expected; `twins` still refused).

**Risk.** Medium-low. Below-threshold ties now wait the action budget (`ACTION_TIMEOUT_MS`) before failing instead of failing at once: a few seconds slower on a genuinely broken step, never a different click. Diagnostics: those cases no longer list `tied` candidates in `recovery.log` (they are not ties). Residual, not fixed here: the landmark heal (`resolver.js:217-230` `nameWords` drops words of 2 characters or fewer, so "27" is not compared) could heal "Pick item 27" onto a lone "Pick item 3" when it is the only button of its kind; see Owner decisions OD-R2-2.
**Docs.** `docs/TRD.md:467` ("Exact beats contained"): add one sentence: contained-in never cuts a number in two, and among several candidates a name that drops a recorded number gets no credit; several candidates that all score under the confidence threshold are a miss, not a tie.

---

## R2-B2 [owner] — LFB-031: `<10` picks `>10`, `$100` picks `₹100`, `C#` picks `C`

**Root cause.** `runtime/app/choice.js:11-21` `_norm` keeps letters, digits, `+ - . ,` and turns every other character into a space. `<`, `>`, `≤`, `≥`, `=`, `$`, `₹`, `€`, `£`, `#`, `%` vanish, so `"<10"` and `">10"` both become `"10"` and match at **rung 2** (normalised equality, `choice.js:109-112`), which runs even with `strict: true` (before a step that cannot be undone). Round 1 widened `_norm` (kept `+ - . ,`), which removed the old accidental ties (`"<10"` vs `"10+"`, `"C#"` vs `"C++"`), so these became picks. The same normaliser builds saved-pick keys (`pick_memory.js:8,12`), so `"<10"` and `">10"` also share a saved pick. Found while checking: the typographic minus `"−500"` picks `"500"` today (rung 2, strict too), because `−` (U+2212) is stripped while `-` is kept.

**Change (one file, `runtime/app/choice.js`; `pick_memory.js` reuses it).** Prototyped; 100/100 choice, near-match, pick-memory and fork tests pass.
1. In `_norm`, first line after `.toLowerCase()`, and the keep-list:
```js
    .replace(/−/g, "-") // the typographic minus is the same sign as "-"
    .replace(/[^\p{L}\p{M}\p{N}\p{Sc}<>=≠≤≥±≈#%+\-.,]+/gu, " ")
    // A sign that changes what a value means is a word of its own: "<10" is not ">10", "$100" not "₹100", "C#" not "C".
    .replace(/[\p{Sc}<>=≠≤≥±≈#%]/gu, " $& ")
```
   (The rest of the chain is unchanged.) The sign set is explicit on purpose: all of `\p{Sm}` would also keep arrows and `×` ("Next →", "Close ×"), and an input "Next" would stop matching a popup button "Next →" (`fork.js:168`).
2. Replace `_codesAgree` (`choice.js:48-51`):
```js
const _SIGN = /^[\p{Sc}<>=≠≤≥±≈#%]$/u;
function _codesAgree(wanted, text) {
  const have = text.split(" ");
  const asked = wanted.split(" ");
  // Numbers and signs are carried whole, and an option never adds a sign the person did not write ("C" is not "C#").
  return asked.every((w) => !(/\p{N}/u.test(w) || _SIGN.test(w)) || _hasWord(have, w))
    && have.every((w) => !_SIGN.test(w) || asked.includes(w));
}
```
3. Update the TRD line (below). No change to `pick_memory.js`: keys change form for values with these signs, so an old saved pick for such a value is not recalled and the person is asked again (safe).

**Regression tests** (add to `runtime/test/unit/test_choice_near_match.js`, all with and without `strict`):
- No pick: `"<10"` in `[">10","20"]` and `[">10","10+"]`; `"≥5"` in `["≤5","9"]`; `"$100"` in `["₹100","200"]`; `"€100"` in `["£100","200"]`; `"C#"` in `["C","Go"]` and `["C","C++"]`; `"C"` in `["C#","Go"]`; `"10%"` in `["10","20%"]`.
- `"−500"` (U+2212) in `["-500","500"]` picks `"-500"`.
- `test_pick_memory.js`: a pick saved for `"<10"` is not recalled for `">10"`.
Near-miss (must keep picking): `"₹100"` in `["₹ 100","₹200"]`; `"$100"` in `["$100.00","$200"]` (not strict); `"Male."` → `Male`; `"Pvt Ltd"` → `"Pvt. Ltd."`; `"R&D"` → `"R&D"`; `"A+"` in `["A+","A-"]`; `"Option (A)"` in `["Option (A)","Option (B)"]`; `"Next"` in `["Next →","Back"]` (strict, the popup case); `"M"` → `Male` (not strict); every existing test in `test_choice*.js` and `test_fork*.js`.

**Behaviour change for the owner (OD-R2-1).** A value without the sign no longer picks the only option with it: `"100"` for `["₹100","₹200"]`, `"Flat 1"` for `["Flat #1","Flat #2"]` now stop with "not one of: ₹100, ₹200" (today: picked, also before an irreversible step). Recommended: accept (fail closed, the stop names every valid option).
**Risk.** Low. Only values that contain the listed signs behave differently. **Docs.** `docs/TRD.md:998` (Replay): add "a currency sign, `< > = ≤ ≥ ± ≈`, `#` and `%` are words of their own: two values that differ only by one are different, and a near match never adds or drops one". `docs/TRD.md:2396` same one-liner if it lists what the normaliser keeps.

---

## R2-B3 — LFB-033: a clean last click reads "couldn't confirm"

**Decision on the right behaviour.** The LFB-019 rule (owner: "request-only last click = couldn't confirm") is for a click after which **nothing a person could see changed** except a data request (an analytics beacon). A clean click whose result appeared on the page is proven, as in round 1: `Done.` When watched it is "Done"; a scheduled run continues. Only the truly request-only case stays "couldn't confirm" (watched: "Done, please check"; scheduled: stop and alert).

**Root cause.** Two places fail to count a visible result:
1. `runtime/app/run.js:661` `weak = ... (gate.requestOnly && !effect && !hasReq && safeToRepeat)` ignores the step's own (not required) checks. In `clean`, `reid`, `late3`, `lf-row clean|reorder`, `lf-tabs clean`, `lf-noread clean` the step's recorded `text_present` check answered **yes** (`accepted renderer yes`), and a `text_present` "yes" is a true witness: `assertions.js:346-380` gives "yes" only when the words were counted before the action and there are more now. Yet `weak` still turned the completed rung into `cant_tell`.
2. `runtime/app/completion.js:156` counts as "visible" only new words inside status regions (`newTexts` over `[role=status|alert|log]`, `aria-live`, non-modal dialogs: `page_scripts.js:872-875`), an indicator, a new address, a download or a new tab. A result written into a plain `<p>` ("Report ready for Acme", the fixtures `app.html:27` and `list.html`) is invisible to it, so `requestOnly` is set (`completion.js:211`). Runs with no own check (`hover clean`, `frames clean`, `cookie1/2`, `news`, `renamed`) fall here.

Why a scheduled run stops: `proof.js:96-99` `nextMove("couldnt_confirm", {attended:false})` is `fail`.

**Change (one file, `runtime/app/run.js`; plus one import).**
1. Capture the page's coarse signature before the last acting step, beside the existing "before" readings (`run.js:1416-1420`, inside `if (proof.effectKind(step) === "upload" || step === ctx.lastActStep)`):
```js
      completion.sigBefore = await capturePreStepSignature(page).catch(() => null);
```
2. In `confirmCompletedInner` (`run.js:443`), right after the `appendRecoveryEvent({ event: "completion", ... })` call and before `warn(v.warning)`, mark a request-only verdict whose page visibly moved:
```js
  // LFB-033: the page's words or controls changed beyond a clock's flicker (the state_changed rule): something a person
  // could see, even outside a status region. Not proof on its own; proveStep weighs it with the step's own checks.
  if (v.requestOnly && completion.sigBefore && signatureChanged(completion.sigBefore, await capturePreStepSignature(page).catch(() => null))) {
    v.pageMoved = true;
  }
```
   Import `signatureChanged` from `./assertions` next to `capturePreStepSignature` (`run.js:73`). `signatureChanged` (`assertions.js:217-222`) is the existing state_changed rule: a new address, a different count of controls, or more than 20 characters of page text (`STATE_CHANGED_TEXT_LEN_TOLERANCE`), so a ticking clock does not count.
3. Replace `run.js:661`:
```js
  // LFB-019/033: "a request alone" means nothing a person could see changed. The step's own check seeing its result, or
  // the page visibly changing (when no own check said "not there"), is a visible change; the click is then judged as before.
  const own = verify && Array.isArray(verify.results) ? verify.results.filter((r) => r.type !== "value_equals") : [];
  const sawChange = own.some((r) => r.answer === "yes") || (!own.some((r) => r.answer === "no") && !!(gate && gate.pageMoved));
  const weak = gate && ((gate.quiet && !proof.safeToRepeat(step)) || (gate.requestOnly && !sawChange && !effect && !hasReq && proof.safeToRepeat(step)));
```
   `value_equals` is left out: a box still holding what was typed says nothing about the click. An own check that said **no** (the recorded result did not appear: `bgonly`, `captcha` with its `about:blank` frame, `noop`) keeps the step "couldn't confirm" even if the page moved.

**Regression tests.**
- Unit, pure (`runtime/test/unit/test_proof.js` or a new `test_request_only.js`): export nothing new; test through the same inputs by extracting the `sawChange` rule into a small pure function in `run.js` if `proveStep` is hard to drive (`requestOnlyWeak(gate, verify, { effect, hasReq, safe })`, exported for the test only), with: own check yes → not weak; own check no + page moved → weak; no own check + page moved → not weak; no own check + not moved → weak; own `value_equals` yes only + not moved → weak; `gate.quiet` on an irreversible step → weak (unchanged).
- Real browser (`runtime/test/e2e/integration_proof_honesty.js`, new cases on its local server): (a) a last click that POSTs and writes "Report ready for Acme" into a plain `<p>`, with an advisory `text_present` check → `Done.`, proof verdict `proven`; (b) same page with no check → `Done.`; (c) a click that only sends a beacon (no visible change) → "couldn't confirm" (LFB-019 stays fixed); (d) a beacon plus a page whose clock text changes every 200 ms (under 20 characters) → still "couldn't confirm".
Near-miss (must keep working): `lf-report bgonly`, `noop`, `stale` (E5), `captcha` stay "couldn't confirm"; `invalid`, `dup`, `progressfail`, `session` keep their failures; a scheduled run of `lf-report clean` ends successfully (no alert).

**Live check.** `run.js lf-report clean|reid|late3|news|bgonly|stale|captcha`, `lf-row clean`, `lf-hover clean`, `lf-tabs clean`, `lf-noread clean`. Expected: the clean variants end `Done.`; `bgonly`, `stale`, `captcha`, `noop` unchanged. One scheduled run of `lf-report clean` (scheduler probe as in `r2/scripts/probe_sched2.py`): finished, no alert.
**Risk.** Low. One extra page read (two `evalOn` calls) on the last acting step only. A result shorter than 21 characters, written outside a status region, on a step with no check of its own, still reads "couldn't confirm" (by design; the person can answer "How can we tell it worked?" to make a check).
**Docs.** `docs/TRD.md:1472`: replace "but nothing a person could see" with the precise rule: the step's own check saw its result, or the page moved by the state_changed rule with no own check saying "not there", counts as visible.

---

## R2-B4 [owner for legal] — LFB-034 dev lane talks to production; LFB-035 old words; LFB-014 card

### LFB-034 — the dev stack hands out the production sync address

**Root cause.** The cloud backend builds `sync_endpoint` from `settings.api_base_url` (`conxa-cloud/backend/app/api/publish_routes.py:185-187`, used by `people_routes.py:179` for `POST /computer-sign-in`). The dev start paths never set `SKILL_API_BASE_URL`, so the developer `.env` value (the production address) is used:
- `scripts/e2e-up.ps1:22-24` (step 3) sets `CONXA_ENV`, `CONXA_DEV_SKIP_AUTH`, `SKILL_ALLOW_NO_PROVIDERS`, not the address.
- `scripts/conxa.ps1:50-75` (dev lane) and `scripts/conxa.sh:34-39` (dev lane) set no address either (`conxa.ps1 dev backend` is the documented way to run the backend).
- Also wrong: `packages/conxa-core/conxa_core/config.py:57-59` loads `.env` and then `.env.<env>` with `load_dotenv(override=False)`; the first file to set a key wins, so `.env.dev` can never override `.env`, the opposite of its docstring (lines 33-38). A developer who puts the local address in `.env.dev` is still sent to production.
Checked and fine: Studio (`conxa-builder/electron/env.js:31,36`, passed to its Python by `backendEnv()`), the runtime (`runtime/app/env.js:55`, applied by `bootstrap.js` before `server.js`'s `CONXA_API`, `server.js:368`) and the Studio's pack builder (`skill_package_builder_output.py:150-156`, `CONXA_CLOUD_API` from Studio wins) all default to `http://127.0.0.1:8000` in dev.

**Change.**
1. `scripts/e2e-up.ps1` step 3, before `Start-Process python ... uvicorn`: `$env:SKILL_API_BASE_URL = "http://127.0.0.1:8000"` (unconditional: the test lane never talks to production).
2. `scripts/conxa.ps1`, dev branch (after line 64): `if (-not $env:SKILL_API_BASE_URL) { $env:SKILL_API_BASE_URL = "http://127.0.0.1:$(if ($env:PORT) { $env:PORT } else { '8000' })" }` (a value the developer set in the shell still wins; a value in `.env` does not).
3. `scripts/conxa.sh`, dev branch: `export SKILL_API_BASE_URL="${SKILL_API_BASE_URL:-http://127.0.0.1:${PORT:-8000}}"`.
4. `config.py:58`: `for _f in reversed(env_files()):` so the lane's own file beats `.env`, as the docstring says (a real shell value still beats both).

**Tests.** `conxa-cloud/tests` (new, small): with a temp folder holding `.env` (`SKILL_API_BASE_URL=https://a.example`) and `.env.dev` (`SKILL_API_BASE_URL=http://127.0.0.1:8000`), `_load_env_files_into_process()` with `CONXA_ENV=dev` and a clean `os.environ` sets the `.env.dev` value; with the variable already in `os.environ`, it is unchanged. By hand: `e2e-up.ps1`, press Refresh in My workflows, check `pack.json` `sync_endpoint` starts with `http://127.0.0.1:8000` and the engine log has no `apis.conxa.in`.
**Risk.** `config.py` order affects the local prod lane too: a key set in both `.env` and `.env.prod` now takes the `.env.prod` value (as documented). Render sets real environment variables, which still win. **Docs.** `docs/TRD.md:2536`: "the dev start scripts (`conxa.ps1`/`conxa.sh` dev, `e2e-up.ps1`) set `SKILL_API_BASE_URL` to the local backend; `.env.<env>` beats `.env`". `CLAUDE.md` Commands: suggest `.\scripts\conxa.ps1 dev backend` instead of bare `uvicorn` (bare `uvicorn` in a shell with a production `.env` still hands out the production address, and without `CONXA_STUDIO_HOME` it stores data under `packages/conxa-core/data`). Ask before editing `CLAUDE.md`.

### LFB-035 — old product words on screens

Visible strings with "skill package" / "skill pack" (grep of `conxa-cloud/frontend/src` and `conxa-builder/electron/renderer/src`, identifiers and query keys excluded):

| File:line | Now | Change to |
|---|---|---|
| `conxa-cloud/frontend/src/AuditPage.tsx:301` | "Workspace event history for skill package operations, releases, billing, and administrative actions." | "Everything that happened in this workspace: workflows, releases, billing and admin changes." |
| `conxa-cloud/frontend/src/AuditPage.tsx:334` | same, "...is a Team-plan feature." | "The workspace history is a Team-plan feature." |
| `conxa-builder/electron/renderer/src/lib/editorHelp.tsx:26-35` (`openSkill`, shown on Human Edit) | label "Editing a skill"; "A skill is one recorded workflow..."; details "...produces a skill package on disk..." | label "Editing a workflow"; summary "Open a recorded workflow here to fine-tune its steps before you publish."; details "Recording and building a workflow saves it on this computer. Editing updates that same workflow (same id and title). Use “Rebuild from recording” only to discard your edits and build it again from the recording." |
| `editorHelp.tsx:38-48` (`resume`) | "Resume a skill", "saved skill", "compiled skill", "raw skill id" | "Open a saved workflow", "saved workflow", "built workflow", "workflow id" (keep the `skill_abc123` example in details: it is the real id format) |
| `conxa-cloud/frontend/src/BillingPage.tsx:97-98` | "Skill Pack Slots", "Published skill pack products" | "Published workflows", "Workflows released to your groups" (check the meter's meaning with the owner if it is not workflows) |
| `conxa-cloud/frontend/src/dashboard/DashboardStates.tsx:140-142` | "...a customer's runtime executes one of your skills. Publish a skill pack, install it on a customer machine..." | "This page fills up the first time someone in your company runs a released workflow. Release one to a group and run it once: health, reliability and recovery numbers appear here within seconds." (the old text also describes the retired installer model) |
| `conxa-builder/electron/renderer/src/lib/errorMessages.ts:79,86,91,92,93,96` | "skill pack" / "skill package" in six messages | "workflow" / "workflows" ("Build this workflow before continuing.", "No workflow has been built in this workspace yet.", ...) |
| `conxa-builder/electron/renderer/src/pages/PublishPage.tsx:179` | fallback "Skill pack publish failed" | "Publishing failed" |

**Not ours to reword: `conxa-builder/electron/renderer/src/pages/LegalGateScreen.tsx:28`** ("The skill packages you create with Conxa can be used, distributed, and sold to your own end customers, subject to your plan.") and line 29 ("built packages"). `KEY_TERMS` is the in-app summary of the Terms the person accepts (`status.documents` with `sha256` hashes, acceptance recorded per version). Its words are a licence statement, and this one also states the old resale model. Changing it must follow a change to the Terms themselves and a new legal version, decided by the owner (OD-R2-3). No code change in this plan.

Also found, not visible (no change): `editorHelp.tsx:97-110` `toolAgentView` ("How Claude sees this skill ... a customer's Claude Desktop") and `toolSelectors` are not used anywhere (`grep editorHelp.toolAgentView` finds nothing); the text contradicts "no link to outside AI apps". Leave for the TODO sweep below.

**Tests.** `cd conxa-cloud/frontend && npm run lint && npm run build`; `cd conxa-builder/electron && npx tsc --noEmit` (or the renderer's lint). Grep check: `grep -rniE "skill[ -]pack(age)?s?\b" conxa-cloud/frontend/src conxa-builder/electron/renderer/src --include=*.tsx --include=*.ts` shows only identifiers, query keys and `LegalGateScreen.tsx`. Any renderer test that asserts an old string (`grep -rn "skill package\|skill pack" conxa-builder/electron/renderer/src --include=*.test.*`) is updated with it.
**Risk.** None (words only). **Docs.** `docs/UI-UX-Brief.md` only if it quotes these strings (grep it).

### LFB-014 limit — chat offers a Confirm card for "31 February"

**Worth fixing now (small).** `conxa-builder/python/conxa_compile/run_chat.py:81-84` `valid_cron` checks field ranges only, so `0 9 31 2 *` passes and chat shows a Confirm card reading "on the schedule 0 9 31 2 *" (raw cron, not plain words); only the schedule store refuses it on confirm (`runtime/app/scheduler_store.js:64`). The same `valid_cron` guards `handlers/my_workflows.py:153`.
**Change.** In `run_chat.py`, add a day check to `valid_cron`: expand the day-of-month and month fields (numbers, ranges, lists, steps; `*` = all) and, when the weekday field is `*`, require at least one (month, day) pair with `day <= (31,29,31,30,31,30,31,31,30,31,30,31)[month-1]`. A day-of-month of `*` always passes. **Tests** (`conxa-cloud/tests/test_run_chat.py`): `0 9 31 2 *`, `0 9 30 2 *`, `0 9 31 4,6 *` refused; `0 9 29 2 *`, `0 9 31 1-12 *`, `0 9 * 2 *`, `0 9 31 2 1` (weekday set: cron runs on Mondays) accepted. **Docs.** None.

---

## Limits from the round-2 verified bugs: fix now or TODO

| Bug | Limit | Verdict |
|---|---|---|
| LFB-014 | Chat Confirm card for an impossible date, raw cron shown | **Fix now** (R2-B4, small). |
| LFB-018 | Robot check recognised only by a provider frame (reCAPTCHA, hCaptcha, Turnstile); the fixture's `about:blank` frame is not | **TODO, high value.** The first-market portals (GST, Income Tax, MCA, TRACES) use their own image captchas ("Enter the characters shown"), not provider frames, so neither the compile drop (`compiler/human_check.py`) nor the run stop (`human_check.js`) sees them: a recorded login would type the old captcha text. Needs a design (recognise a captcha box by its own label/name/image at compile, ask for a hand-over). New TODO under LF-9 or EXEC-21. Not a quick fix: guessing from words on a page risks false stops. |
| LFB-015 | The run result does not say a cookie notice was accepted | Already TODO BUILD-123. Leave. |
| LFB-007 | A file held open but idle more than 60 s is run as it stands | Design limit of the 60 s rule; the plain alert works. Leave (note in BUILD-123). |
| LFB-021 | Rename onto an irreversible-sounding name tested by unit only | Leave; covered by unit tests. The number case is OD-R2-2. |
| LFB-022 | A 404 download link waits 120 s | Already TODO EXEC-76. Leave. |
| LFB-012, LFB-013 | Date/number and row-across-pages rules still not wired | Already LF-9. Leave. |
| LFB-001..004 | Fixed; LFB-031 is the remaining class | R2-B2. |
| A11 (setup) | The 3 replayed scrolls ran in 10 ms, so only the first started a load | R2-B1 point 4 lets the click wait for the load. If the live check still shows 20 items at the click, add a TODO: a scroll step with no target waits for the page to settle (`settle.js::waitForSettle`) before the next step. |
| LFB-035 sweep | Many more "skill"/"customer" words remain in less-used screens (`GroupPage.tsx:28-29` "for customer installation", `WorkflowDetailPage.tsx:99,175`, `FleetPage.tsx:160`, `DiagnosticsPanel.tsx:121-133`, `ParameterizationDrawer.tsx:271`, `GroupPage.tsx` (renderer) `:337`, `HumanEditPage.tsx:112`, unused `toolAgentView`) | **TODO** (S3): one wording sweep of both apps against the PRD vocabulary. |

New TODO entries to add when the batches land (`TODO.md`, PILOT P2 beside BUILD-123): the image-captcha item (LFB-018 limit), the wording sweep, and OD-R2-2 if the owner picks the recommended rule but it is not built in R2-B1.

---

## Owner decisions

**OD-R2-1 (R2-B2): a value without the sign the options carry.** After the fix, `"100"` no longer picks `"₹100"` when the options are `₹100, ₹200`, and `"Flat 1"` no longer picks `"Flat #1"`. Options: (a) stop and name the valid options (fail closed); (b) allow it as a near match with the "I picked" note, only when not before an irreversible step. **Recommended: (a).** It is what "Ask, don't guess" says, the stop message lists every valid choice, and (b) can be added later as one rule if lists from the first market need it.

**OD-R2-2: should a rename heal ever cross a different number?** The landmark heal (OD-2: "heals only on a shared word") ignores words of 2 characters or fewer, so "Pick item 27" shares "pick" and "item" with "Pick item 3" and could heal onto it when that is the only button of its kind on the page. Options: (a) a number in the recorded name must still be in the new name, except a count that disappeared altogether ("Inbox 3" to "Inbox"); (b) leave as is. **Recommended: (a)**, built in `resolver.js::slightRename` with the `numberWords` helper from R2-B1 (one line: `if (numberWords(norm(was)).some((w) => !numberWords(norm(now)).includes(w)) && numberWords(norm(now)).length) return false;`), tests: "Pick item 27" never heals to "Pick item 3"; "Inbox 3" heals to "Inbox"; "Save" heals to "Save changes".

**OD-R2-3 (LFB-035): the legal summary.** `LegalGateScreen.tsx:28-29` still says "skill packages ... can be used, distributed, and sold to your own end customers". This is a licence statement, not interface text: we do not edit it. **Recommended:** the owner (with whoever owns the Terms) updates the Terms for the whole-office model, bumps the legal version, and the summary line changes with it.

No other decision needed: LFB-033 follows the existing owner decision for LFB-019 (request-only = couldn't confirm), scoped to "nothing visible changed".

---

## Not-real bugs

None. All five are real. Partial: the number dropped from "Pick item 27" at compile (LFB-032 layer 2) came from the tester's harness losing the snapshot (`rec.py` records snapshots under the default data folder and compiles with `settings.data_dir` patched to a temp folder); with a snapshot the compiler keeps the number. The runtime fault (layer 1) is real regardless and is what R2-B1 fixes. For future runs: compile in `rec.py` with the same `settings.data_dir` the recorder used.
