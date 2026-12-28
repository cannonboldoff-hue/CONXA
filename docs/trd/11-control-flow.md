# 11. Control-Flow Steps

Control-flow steps are flattened into top-level execution-step fields by `skill_package_builder_saved_skill.py::_saved_step_to_execution_step`, recursively for nested bodies. A step whose required content is missing returns `None` and **silently vanishes** from `execution.json`, so every gate below must reject bad shapes before packaging.

**Version gate.** An older runtime silently no-ops an unknown `type`, which skips an entire branch body or loop. `SkillMeta.required_runtime` (checked with `semver.satisfies` at execute time) is the guard. `skill_package_builder_output.py` still defaults `CONXA_REQUIRED_RUNTIME` to `>=1.0.0` pack-wide (the first released host); set it explicitly for packs using these step types (see `NOTE(branch-steps)`). The handlers now ship in tagged app layers, so the default can be raised (§17).

## 11.1 Branches: `if_present`, `try_dismiss`, `wait_for_one_of`

Optional interstitials (consent banners, optional MFA, A/B variants) would otherwise look like selector failures and spend Tier B tokens.

| Type | Shape | Behavior |
|---|---|---|
| `if_present` | `{selector\|identity_bundle, timeout_ms, steps}` | If the target appears within `timeout_ms`, run `steps` |
| `try_dismiss` | `{candidates, timeout_ms, popup}` | Click the first present candidate, unless it sits in another popup than the recorded one (`popup`, §10.4), a sign-in or a choice popup. Never Escape: `fallback_escape` is still accepted and ignored since 2026-12-26. When none was present the step's effect check does not apply: nothing was pressed (PG-24). A confirm-only question before it is asked whether or not the popup is there |
| `wait_for_one_of` | `{options: [{selector\|identity_bundle, steps?}], timeout_ms, required?}` | First option to appear wins and runs its steps. Timeout is a no-op unless `required: true`, which fails normally (and may recover) |

**Runtime** (`handlers.js`, `run.js`): `probePresent` is a non-throwing probe (selector count or `identity_bundle.signals`, polled via `pollPositive`). `runBranchBody` dispatches nested steps through `executeStep`/`HANDLERS`, swallowing errors. It is best-effort: no tab resolution, GATE/VERIFY, recovery, cancellation, or dry-run skip. Nested steps with only a `selector` are normalized by `resolvableBranchStep` into `_explicit_selector` mode.

**Schema:** `SkillStep.branch` holds `steps`, `candidates`, `options`, `timeout_ms`, `required`. Nested entries are saved-`SkillStep`-shaped dicts. The kinds are in `NO_RECOVERY_ACTION_TYPES`, `SELECTOR_ACTIONS`, and `INSERTABLE_ACTIONS`, not `MARKER_ACTIONS` (they have real probe targets). `runtime/test/gate-skill/` has a worked `if_present` example.

**From recording.** The recorder never emits branches; it observes. `bridge.js::detectOptionalContainer` walks up to 10 levels from the target for `[role=dialog]`/`[aria-modal=true]` (always stamped) or a consent-token id/class (`cookie`, `consent`, `gdpr`, `onetrust`, `truste`, `banner`), checked against recent `dom_diff.added` signatures (`_containerAppearedRecently`; unconfirmable still stamps). A match sets `optionality = "stochastic"` and `branch_hint = {kind: "try_dismiss", container_signal}`, carried verbatim to `SkillStep.optional_hint`. Two consumers convert it, both via `second_opinion.py::build_try_dismiss_from_hint` (see the CLAUDE.md invariant):
1. compile time: `suggest_optional` (§7.3);
2. review time: Human Edit's "Optional popup?" question (`ReviewQuestionsDialog.tsx`) → `cmd_confirm_optional_interstitial` → `confirm_optional_interstitial`. This is a structural mutation that bypasses `patch_gate`.

Either way the hint is consumed once, and there's no un-confirm.

**Editor.** All three are insertable. `if_present` bodies are editable via `insert_branch_step`/`delete_branch_step`/`reorder_branch_steps` and `cmd_patch_step(path="branch.steps[N]")` through `_apply_step_patch` (selector gates + bundle rebuild). `validate_editor_patch(in_branch_body=True)` rejects `recovery`/`validation` keys (dead config in a best-effort body). `candidates`/`options` accept quality-gated `branch` patches but have no dedicated UI (`BranchBodyEditor.tsx` covers `if_present` only). `StepEditorDTO.branch_summary`/`branch_steps` project them read-only.

## 11.2 Iteration: `for_each`

```jsonc
{ "type": "for_each",
  "rows": { "container_selector": "table#invoices tr" },  // live DOM scan …
  // "items": "files",                                    // … OR a named runtime input
  "as": "row",                  // body reads {{row_id}}, {{row_index}}
  "max_iterations": 50,         // required
  "on_row_error": "stop",       // "stop" (default) | "continue"
  "steps": [ … ] }
```

Exactly one of `rows`/`items`/`items_rows`. Enforced in `_saved_for_each_step` (compile) and `patch_gate.py::_validate_for_each_source` (against the step's effective, merged `for_each`).

**Table loops (`items_rows`, EXEC-60).** `items` splits one text input on commas, so a row can carry only one value. A loop that needs several values per row names a *table* input instead: `items_rows: "mails"` plus `columns: ["to","subject"]`, and the body reads `{{row.to}}`, `{{row.subject}}` (grammar: one optional `.column` part, shared fixture `runtime/test/fixtures/placeholder_cases.json`, read by `interpolate.js` and `placeholder_grammar.py`). The input is `type: "rows"` in the document (editor, `columns` required, 1 to 12 unique names) and a JSON-Schema array of objects in the pack (`inputs.json`, with `columns`). `run.js::runForEachStep` reads it with `resolution.js::readTableRows`: an array of objects, or its JSON text; every declared column must hold a value in every row (a blank column ends the run before the first row, because an empty `{{row.to}}` is how a message goes to nobody); rows are never merged or dropped (unlike `items`, identical rows all run); the cap, per-row proof, dry-run gates and the loop cursor are unchanged (row ids are positions, so a resumed run finds the same row). `{{row_id}}` is the first column's value. **Fail closed on an older engine:** the packager emits the loop as its own step type `for_each_rows` and adds the `loop_rows` capability to the manifest's `required_capabilities`; an engine that knows the gate refuses the pack before step 1, one that does not fails at the step with "Unrecognized step type" instead of reading the table as text and finishing Done. Studio's test card takes a table as lines (`a@x.com | Hello`, one row per line, `handlers/test_flow.py::rows_from_text`; a saved default, JSON text, is shown as those lines by `rows_to_text`). When `wrap_repeated_entries` turns recorded copies into a table loop, a check on any body step that names a first-copy typed value (the Add click's "you see Alice") is rewritten to `{{row.<column>}}`, or dropped when it is an optional check on a word of that value (`_template_assertion_targets`, the same rule as `parameterize_literal`; longest value first, and only outside a `{{token}}` already in the check, so "Saved Alice Adams" gets both columns and "alice@example.com" stays the email), so later rows are not checked against row 1. The app layer's `capabilities` list is written by both builds (`scripts/build-app-local.ps1`, `build-runtime-app.yml`) from `runtime/app/version.json`, never a copied list (`test_app_capabilities_source.py`). **Chat makes and changes table loops (EXEC-63).** `for_each.items_rows`/`columns` stay out of `_LOOP_FIELDS` (a single patch cannot swap the one row source); instead two structural ops, each one code-owned write on one change card: `set_loop_table {step_key, columns}` (`loop_mutations.py::set_loop_table`) turns an `items` loop's input into a `rows` input with those columns (same id and label; a comma default fills a one-column table) or changes a table loop's columns (recorded rows are kept only when every row still has every column), and switches the loop to `items_rows` in the same write; the body is untouched (`{{row_id}}` is the first column). It refuses a loop that reads rows off the page, a column a body step still uses, and an input used outside the loop. `make_table_loop {from_step_key, to_step_key, columns: [{name, step_key}]}` (`make_table_loop`) wraps recorded steps into a table loop by the same rewrite as repeated entries (`wrap_repeated_entries` with one copy): each named type/fill step's value becomes `{{row.<name>}}` and the list starts with the recorded row (no default when a value is unknown). The model names steps and column names only; the gate dry-runs the same mutation (`copilot_proposals.py::apply_table_loop_op`) and Apply runs it.

**Repeated entries become a table loop (2026-11-16).** `compiler/loop_suggestion.py::detect_repeated_entries(steps, literal_of)` finds the longest run of 2+ back-to-back copies of one block whose action/element sequence matches (`repeat_signature`: action + `step_key` base, so a fresh copy of the same form matches) and whose typed values differ in at least one position; identical copies are not a list. Differing positions become columns (named from the first copy's input binding, `_2` suffix dropped; at most 12), values typed the same in every copy are `fixed`. Clarify asks it first (`repeat_rows`, `_PRIORITY` -0.5, cost 1.0 so it is never assumed; reworded by the model like any question, never decided by it) and leaves the run's values out of the `values` question. **Yes** runs the `wrap_rows_loop` op: `editor/loop_mutations.py::wrap_repeated_entries` re-checks the repeat on the live document (`suggestion_stale`), keeps the first copy as the body with `{{row.<column>}}` in values and in checks that named them, restores fixed values, removes copies 2..N, declares a `rows` input `entries` whose default is the recorded rows (JSON text), drops the old per-copy inputs, one undo entry. Questions about the removed steps are marked superseded ("Now part of the repeated steps") and the re-check asks the new ones. **No** patches every step in the run back to its recorded value and drops their inputs. Because an `agent_span` refuses to run inside a loop (`run.js`), a `confirm` question on a `for_each` whose body holds an irreversible step inserts the approval once, before the loop. The test guard still pauses inside the body with its row cursor. Human Edit's review dialog offers the same question while its card is open (`ReviewQuestionsDialog.tsx`, Yes = `list`, No = `same`) and answers it through that card, so both places reach one answer; an answer that fails is handed back to the conversation.

- **Real execution per row.** `for_each` is intercepted in `executeOneStep` and calls `executeOneStep` for every body step per row, so the body gets tab resolution, GATE/VERIFY, settle retry, full recovery, cancellation, and dry-run's destructive skip. This is unlike `runBranchBody`.
- **Row sources:** `resolution.js::enumerateRows(page, spec, cap)` lists every matching row with its full trimmed text as the identifier, **once, before the loop** (re-enumerating a mutating list skips or double-processes rows). `splitListInput(raw, cap)` splits an input on commas (or takes an array), trimming, deduping, and capping identically.
- **Per-row scoping is entity binding:** body steps carry `entity_binding.identifier: "{{row_id}}"`. `inputs.<as>_id`/`<as>_index` are set per iteration and restored (or deleted) after the loop. `entityRoots` requires exactly one matching row, so duplicate row text fails closed. An `items` body usually has no binding, and `entityRoots` no-ops.
- **Caps:** `max_iterations` is required at compile time and clamped at runtime by `CONXA_MAX_LOOP_ITERATIONS` (default 100, `run_config.js`).
- **Errors:** `on_row_error: "stop"` halts on the first failed row (a silently skipped row is an unnoticed partial write); `"continue"` is opt-in. Cancellation and a hand-over pause always propagate. The loop pushes to `state.warnings` when it finds zero rows/items or finishes with failures under `continue`.
- **Entity binding for every step:** `build.py` detects bindings on all steps, not only irreversible ones. The publish gate stays irreversible-only but recurses into `for_each.steps`.
- **Loop variables are never inputs:** `upload_binding.py::for_each_loop_variable_names` excludes `{{<as>_id}}`/`{{<as>_index}}` (and, for a table loop, `{{<as>.<column>}}`) from auto-declared inputs in both `reconcile_inputs_with_step_values` and `_merge_saved_inputs_with_execution_placeholders`, alongside the `downloaded_file*` family.
- **Editor:** insertable (category `iteration`), scaffolded by `_new_manual_step`, validated by `_validate_for_each_patch` (`steps` rejected on the parent patch). `StepEditorDTO.for_each_summary`/`for_each_steps` project the body read-only (`"{skill_id}:{i}.for_each.steps[j]"`). No dedicated nested-body UI yet (PROD-3-UI).

**`download_observed` fails loudly.** The marker throws `badInput` when no download arrives, when the race resolves nothing, or when the entry has no `.path` (`saveAs()` failed). So a download loop stops on the first missing file instead of "succeeding" with partial or no downloads. A saved file that is really a web page (its first bytes are `<!doctype html` or `<html`, and its name does not end `.html`/`.htm`) is refused the same way.

**Download lifecycle (2026-10-24).** Studio's panel (`conxa-builder/electron/browser_panel.js::_hookDownloads`) tracks each download as `progressing → completed | cancelled | interrupted` with received/total bytes, pushes the list to the renderer on the `panel:tabs` message (`downloads`), and `BrowserPane.tsx` draws a Chrome-style Downloads button and list (cancel, retry, open, show in folder, clear). `saveDownload` fails with a typed prefix (`cancelled:`, `interrupted:`, `timeout:`, `empty:` — size 0 or ≠ reported total). The recorder turns such a failure into a `download_observed` event with `payload.status` (`cancelled|interrupted|timeout|empty|failed`) and `reason`; a payload with no `status` means completed. `_BindingState.add_download` skips non-completed downloads, so no upload binds to a file that never existed. At replay `server.js` keeps the failure reason (`{error}` queue entry) and the handler reports cancelled / interrupted / empty / timed-out distinctly; `CONXA_DOWNLOAD_WAIT_MS` (default 120 s) is the budget for a delayed download, and on a host panel it covers the transfer too, so a stalled download ends as "did not finish downloading within 120 seconds". `host_browser.js::_controlPost` relays the host's `{error}` text on a non-200 reply (a bare "HTTP 500" hid the typed prefix), and a `save_download` the host never answers becomes `timeout:`. Known limit: a replay that succeeds where the recording failed shifts later `downloaded_file_N` numbers by one.

**Second opinion guards relevant to loops:**
- `parameterize_literal` refuses any `value` already containing a `{{placeholder}}` (`PLACEHOLDER_RE`), so auto-bound download placeholders survive.
- `flag_noise` never archives a step that triggers a download or file chooser. `_review_inputs` computes `causes` (`file_download`/`file_chooser`) by looking past markers to the next real step; the prompt and `_validate_findings` refuse such findings, and `archive_flagged_steps` independently recomputes the lookahead and refuses (the structural guarantee).
- A click followed on the same tab by typing, focusing or picking in a different box is never archived (`build_review.py::_box_opening_sequences`): it may be what opened that box, which the recorder cannot see inside a web component.

### "Generalize to a loop" suggestion

`compiler/loop_suggestion.py::detect_download_upload_loop_candidates` is fully deterministic. It fires when an upload is bound to exactly `{{downloaded_file}}` and that download's filename appears in an earlier `navigate` URL. Matching uses `url_contains_literal`/`replace_url_literal`, which decode the URL (`unquote`) rather than encode the filename (`C%2B%2B.gitignore`). v1 is URL-based only.

Once detection returns, `build_review.py::_rewrite_loop_suggestions_for_review` optionally replaces each suggestion's `why` with a plainer sentence written by the compile's own `workflow_review` call (BUILD-55: it is asked about each loop up front as `loop_candidates`, keyed by the deterministic `wrap_start_key|upload_step_key` pair, and answers `loop_copy`; no call of its own) before it reaches Human Edit's mandatory review popup (`ReviewQuestionsDialog.tsx`) — copy only, cached with the review, and when it is missing or unusable (the review failed, no sentence for this loop, empty, over 400 characters, or containing `{{`) the deterministic `why` built above is used verbatim. Never touches `wrap_start_key`/`wrap_end_key`/`upload_step_key`/`template_literal`/`redundant_click_key`, so a failed rewrite changes nothing but the sentence a reviewer reads, and it never marks the compile `degraded` — a worse sentence is not a worse compile.

The call is grounded in the actual steps, not a bare filename: `_rewrite_loop_suggestions_for_review` resolves `wrap_start_key`/`wrap_end_key`/`upload_step_key` back to real compiled steps and hands the LLM a small role-tagged list (`role`: `"acquire"` | `"upload"`, plus that step's own `action` and `intent`/`semantic_description`; never a selector/target/identity_bundle). An earlier version passed only `{filename, removes_click: bool}` — with no picture of what the workflow does, the model confidently described the wrong mechanism (a delete) for what is always a download-then-upload pattern; the system prompt now states that pattern explicitly and the `role` tags rule out that guess.

This isn't a one-off fix bolted onto loop suggestions specifically — three small, generic pieces were pulled out so the next "make some compiler-generated text friendlier for a reviewer" need doesn't re-derive the same plumbing a third time (mirroring why `llm/llm_cache.py` itself got extracted — see that module's own docstring): `compiler/step_key.py::step_key_index_map` (the key→step-index lookup, companion to `step_keys()`), `compiler/step_description.py::describe_step` (the selector-free `{role, action, description}` shape any step can be reduced to for an LLM/reviewer), and `llm/copy_rewrite.py::rewrite_advisory_text` (the cache/fallback/failure-logging dance every advisory copy-rewrite task needs — `llm/loop_suggestion_copy.py` was removed in BUILD-55 once its sentence moved into the review call (`copy_rewrite.py` still serves other copy tasks)).

- If the step before the `navigate` is a click on the same tab whose fingerprint text (`inner_text`/`aria_label`/`label_text`/`title`, never a selector) contains the filename, it's recorded as `redundant_click_key` (with a deterministic, no-LLM `redundant_click_why` one-liner) and the range extends to cover it.
- Findings go to `compile_report["for_each_suggestions"]`, computed after the second opinion settles.

**Two separate Human Edit questions, one atomic write (2026-09-27).** `redundant_click_key` genuinely being present drives a SECOND popup — "remove this leftover click too?" — asked only after the loop question itself is answered Yes, never folded into it. The click is never wrapped into the loop body regardless of that answer — a hardcoded click on one fixed filename would fire on every iteration only to have the per-item navigate override it — the only question is whether it's archived (Yes) or left in place as an inert standalone step immediately before the new loop (No). Both outcomes still land in the same single atomic write: `apply_for_each_loop_suggestion(doc, suggestion, remove_redundant_click: bool = True)`, `cmd_accept_for_each_suggestion`'s `remove_redundant_click` payload field.

`ReviewQuestionsDialog.tsx` itself has no idea any of this exists — it's a generic driver over a `ReviewItem` contract (`nextQuestion(answersSoFar) → {title, description} | null`, `commit(answersSoFar) → Promise<WorkflowResponse>`), not a hard-coded two-question flow. `buildLoopSuggestionReviewItem` is the one small function that knows a loop suggestion can need up to two dependent Yes/No answers before its one real mutation; a future compound suggestion needing its own multi-question chain (any number of questions, any dependency between them) writes its own `ReviewItem` builder and never touches the dialog. `buildOptionalPopupReviewItem` is the other current builder — a plain one-question item, showing the same contract covers the simple case too.

**Accept** (`loop_mutations.py::apply_for_each_loop_suggestion`, `cmd_accept_for_each_suggestion`) is one atomic write, because `patch_gate` rejects `steps` on a `for_each` patch and an empty loop vanishes at packaging. The write:
- re-resolves every `step_key` and re-checks the URL match;
- wraps the range;
- templates the filename to `{{<as>_id}}` in the body's `url` and in `entity_binding.identifier` (case-insensitive substring, via the same rule as `upgrade_entity_binding_identifiers`; other text is never rewritten);
- rebinds the upload to `{{downloaded_files_dir}}`;
- declares the `files` input through `_validate_skill_inputs`;
- when `remove_redundant_click` (default true): archives the redundant click as `superseded_by_loop_navigate` in the document-level, append-only `doc["editor_archived_steps"]` (compile never touches it; the evidence bundle concatenates it with `compile_report["archived_steps"]`); when false: leaves it as an ordinary step immediately before the loop, unarchived, unwrapped.

Any apply clears **all** pending suggestions, since moving a `download_observed` shifts sibling occurrence ordinals.

**Reject** (`cmd_reject_for_each_suggestion`) logs to `edits.jsonl` with `source="for_each_suggestion"`. `workflow_dto.py::_compile_health` filters rejected suggestions on every read (`loop_suggestion.filter_rejected`), so a reload doesn't resurface them. UI (2026-09-27): no longer a dismissible banner — `ReviewQuestionsDialog.tsx`, the mandatory Yes/No popup Human Edit opens with (see App-Flow.md), Accept/Reject-s each pending suggestion before the editor becomes interactive.

Tests: `runtime/test/unit/test_for_each.js`, `test_download_race.js`; `conxa-cloud/tests/test_for_each_compile.py`, `test_for_each_patch_gate.py`, `test_for_each_dto.py`, `test_for_each_mutations.py`, `test_publish_entity_binding_gate.py`, `test_second_opinion.py`, `test_editor_derived_sync.py`, `test_loop_suggestion.py`, `test_apply_for_each_loop_suggestion.py`, `test_workflow_dto.py`, `test_loop_suggestion_review_context.py`, `test_step_description.py`.

## 11.3 AI Review Step (removed 2026-11-06)

The `ai_review` step is gone. Its job, an author-placed question the MCP caller answers with a structured object
that is bound into `inputs`, is now an `agent_span` with no allowed actions and an `answer` schema (§11.7). A
workflow pack that still contains an `ai_review` step is no longer understood: `handlers.js::executeStep` throws on
the unknown type (the skill fails loudly instead of silently skipping a guard), and the vendor rebuilds and republishes
it from Human Edit after re-creating the step as a question span. `review_results` (the resume payload) is kept
only for popup decisions (§11.4 / outcome forks).

## 11.4 Hand-Over Step

`handover` yields the live page to a **person** (2FA, CAPTCHA, e-signature, one-off login), then takes it back. Outside the recovery cascade, like `agent_span`. Only the hand-over shape of EXEC-21 is built. **Approve / reject is answered by `handover`** (2026-10-30 decision): a person who approves clicks Continue; a person who does not approve cancels the run, and `handover` has no separate reject outcome. A confirm-only `agent_span` question is answered by a person only in a Studio test; in a real run the connected model asks the chat, so it must not guard anything consequential on its own. Supply-a-judgement is answered by an `agent_span` question.

**Resume signals** (`runtime/app/handover.js::arm()` → `{signal, disarm}`; the first to fire wins; `disarm()` is idempotent):
1. an in-page "Done — resume workflow" banner: `context.exposeBinding` + `addInitScript`, plus an immediate `evalOn` on every live page, so it survives navigation and new tabs;
2. a file drop at `~/.conxa/resume/<run_id>.cmd` (`fs.watch` + 5 s poll), written by `conxa-runtime.exe resume <run_id>` (host subcommand in `bootstrap.js`);
3. a loopback HTTP listener (`127.0.0.1`, random port, per-pause token). This is the runtime's only inbound network surface and exists only while a hand-over is pending.

**Input shield (a person never touches a page the runtime is driving).** In a host panel (the Conxa app's browser pane) a transparent view sits over the run's page and takes the person's native mouse input, while the runtime's CDP input goes straight to the page beneath it (`browser_panel.js::_addShield`). CDP `Input.setIgnoreInputEvents` was tried and rejected: it also drops Playwright's click, hover, key and wheel. A sign-in tab, and any popup it opens, is never covered. The shield also takes the keyboard. The runtime drives it through control op `input` (`host_browser.js::setInputOpen`): `server.js` asks for the shield once at run start, `handover.js::arm()` takes it off, and `disarm()` puts it back. A hand-over is the only planned moment a person acts in the page. It also ends with the run, a recorder adopting the view, or the panel closing it. A plain Chrome window (no host panel) has no shield yet.

**Two speeds.** One shared wait, `run.js::waitForPerson` (used by the `handover` step and by `on_missing: "ask"`), races the signal against Stop and `CONXA_HANDOVER_INCALL_MS` (120 s). If the person is there, the run continues inside the same call; Stop closes the listeners and ends the run as cancelled. The wait is told to the app as it begins, as a `step_<i>_handover_start` phase with `waiting` (`popup`, `record`, `page`), and the step's own phase follows when the person is done (PG-47); a parked wait carries the same word in `_meta["conxa/handover"].waiting`, where only `sign_in` is shown as a sign-in (PG-49). A run that goes on by itself after a parked wait or a sign-in keeps asking before steps that can't be undone (`_pause_before_irreversible`). Otherwise it throws `handoverPause` and `server.js` parks the page, with three differences from an `agent_span` park. Two cases never park and instead stop the run in plain words ("Nobody pressed Done within N minutes, so the run stopped at this step. Nothing after it ran.", flags `handoverFailed` + `handoverTimedOut`, no recovery, browser closed like any failure): a wait inside a `for_each` or branch body (no single row to resume at), and any run started with `CONXA_HANDOVER_NO_PARK=1`. Build Studio's test sets that plus `CONXA_HANDOVER_INCALL_MS=600000`, so a test waits up to 10 minutes inside the call and never parks; past that the runtime answers with `_meta["conxa/couldnt_run"] = {kind: "handover_timeout"}`, which Studio shows as "couldn't run" and leaves the last test result alone.
- **The host lock is released** during the pause (`HANDOVER_PARK_TTL_MS`, 30 min, is too long to block sibling runs) and re-acquired on resume.
- **Extra tabs stay open** (the person may be mid-OAuth).
- **No divergence refusal:** page change is the point. `handover.js::revalidate()` re-resolves the recorded tab via `resolveStepPage` (never "whatever is current"), checks it's open, and, if `resume_when` was declared, requires that probe to be true. Otherwise the step fails cleanly with a plain message (`handoverFailed`, never parked). The same `revalidate()` runs on a resumed call too, before the next step.

**Self-driven resume:** when parking, `server.js` attaches `armed.signal.then(...)`; when a signal fires, the same process calls its own `_handleTool("execute_skill", {resume_from, watch: true})`, the same path an agent would use. The self-resume passes the original `_run_id`, so the pause text names the run id and `get_execution_status` reads the final result under it.

**Authoring:** `action_registry.py` lists `handover` (validation category). Its value field is the **message shown to the person** (`VALUE_LABELS`). `handover_*` fields: `on_failure` ∈ `{abort, continue}`, optional `resume_when` + timeout. Flattened to `{type: "handover", message, on_failure, resume_when?, resume_when_timeout_ms?}`; no message → dropped.

**Unknown step types fail loudly.** `handlers.js::executeStep` throws on any type that isn't a known handler or one of the `run.js`-intercepted types (`agent_span`, `handover`, `for_each`, `outcome_fork`), so a guard step never silently vanishes on a newer runtime. Older runtimes still no-op, hence the version gate above.

**Limitations:** a person can't operate a native `alert`/`confirm`/`prompt` (the run's dialog listener intercepts it at CDP). Inside a `for_each` or branch body a hand-over that runs past the in-call wait stops the run in plain words and closes the browser (no restart from step 0); there is no compile-time guard, and resuming at the row stays future work under EXEC-22. The banner shows only on the run's own pages (and windows they opened): its binding is named per hand-over and answers "ping" only for those pages, and it is drawn again after a navigation. Not durable across a runtime restart (EXEC-22).

## 11.4a Outcome Forks (popups that need a decision)

**Why.** A recorded popup like Drive's "file already exists: Replace / Keep both / Cancel" used to be treated as a nuisance: the recorder flagged the click as an optional interstitial (§11.1) and it became a `try_dismiss` whose first candidate was the button the author happened to press. That replayed one recorded choice forever (even "Replace"), pressed Escape (often Cancel) when the button was missing, and said nothing about the case where the popup never appears. A decision dialog is a different kind of thing: the app can legitimately land in several states, and what to do in each is a *policy*, not a selector.

**Recording.** `bridge.js::buildDialogContext` captures, for any action made inside a `dialog`/`alertdialog`/`aria-modal`/`<dialog open>` container, the popup's title, message and **every** visible button (the clicked one marked `chosen`) as `RecordedEvent.dialog_context` (`conxa_core/models/events.py::DialogContext`). Native `alert`/`confirm`/`prompt` events get the same shape (OK/Cancel) from `recorder/session_payloads.py::_native_dialog_context`. The field must be on both the observation allow-list (`session.py`) and the model, or `run_pipeline`'s re-validation drops it.

**Compile.** `compiler/outcome_fork.py` (pure, no LLM) runs after bindings and before the compile report / second opinion (`build.py`). `classify_dialog` → `decision` | `dismissable` | `consent` | `form`; only decisions become forks (consent banners, close-only popups, forms and native dialogs keep today's path). A run of consecutive steps inside one decision dialog collapses to one `outcome_fork` step (`SkillStep.outcome_fork`, shape in Backend-Schema §3.4j). The recorded option reuses the real compiled step(s); every other button gets a deterministic click from `editor/overlay_identity.py::bundle_from_descriptor`, scoped `<container> >> …` — **no model writes a selector**. Option `role` comes from a fork-local word list (replace/overwrite/discard/delete/remove/…, deliberately *not* the global destructive tokens) plus the recorded step's `consequence`; consequential options get `identity_bundle.destructive = True`. The step that opened the dialog has its required "dialog present" assertion relaxed, so the no-popup outcome doesn't fail VERIFY. Defaults before review: a harmless recorded choice → `auto` (`author_approved: false`); a consequential one → `ask_human`. The popup's message text never leaves the compile (`signals.dialog_context` is stripped; only value-free `message_tokens` ship).

**Runtime.** `run.js::runForkStep`, intercepted in `executeOneStep` like `for_each` (the chosen option's steps run through the real `executeOneStep`: tab resolution, GATE/VERIFY, recovery, dry-run skip — unlike best-effort `runBranchBody`). It watches up to `timeout_ms` (1.5–8 s, default 4 s) using `page_scripts.dialogProbe` and the native `dialogQueue`, then `fork.js` (pure) decides: `matchState` matches on title + the full button-label set (a missing button, a different title, or two equally good states → `unknown`, never first-wins); `decide` applies the policy:

| Policy | Behaviour |
|---|---|
| `auto` | run the named option; a **consequential option without `author_approved` stops the run** (never run, never asked about by default) |
| `by_input` | the caller's input (a `select` with the option labels + `ask`, default `ask`) picks the option via `choice.js::matchOption`; a bad value is `badInput`, `ask` pauses **only when the author chose it** (`policy.reviewed`), otherwise stops |
| `ask_human` | pause **only when `policy.reviewed` is true** (written by `set_fork_policy`); a compiler-written or older `ask_human` stops instead |
| `continue` | leave the popup alone and carry on (the default for a popup the recording never saw) |
| `stop` | fail with the policy's message |

**Nothing pauses on its own.** A surface the fork does not list (a toast, a progress panel such as Drive's "Uploading 1 item", a popup nobody taught it) is watched for up to `timeout_ms` — a known state ends the wait, anything else is re-looked at, so one that goes away counts as clean — and then follows `unknown_policy`: `continue` by default (an older compile's `ask_human` also means continue) or `stop`. Nothing clicks it; the run goes on as recorded, the warning `"<title>" was on screen and was left alone` travels with the run, and if it really blocks the next step that step fails with the warning attached. A person is asked only where one asked to be (a `reviewed` policy from the editor's `set_fork_policy`, an author's `app_policy: ask_human`, or a `handover` step added through chat). `dialogProbe` also reports `modal`, `live` and `progress` and prefers the topmost modal, so a late tray cannot shadow the real question; those facts feed wording and logs, never a pause. The same "is this a decision" definition is held by one fixture, `runtime/test/fixtures/decision_surface_cases.json`, which both `fork.js::isDecisionDialog` and `outcome_fork.py::classify_dialog` are tested against. After running an option the popup must be gone (`pollNegative`) or the step fails. A pause inside a `for_each` degrades to a stop (the cursor can't be kept), and a destructive option with the RT-9 guard on pauses at the fork's own index. Audit: telemetry `fork_observed/fork_decided/fork_clean/fork_unknown/fork_paused/fork_answered`, recovery-log `fork_decision`.

**Asking a person.** A pause parks the page exactly like `agent_span` (`server.js`, `forkStepIndex`, valid choices stored on the park) and returns `fork_pause.js::buildForkRequest`: plain-language question, the choices (a state's own options plus `__stop__`; the by-label branch for a popup the fork does not list remains for the answer path but no run reaches it by default now), the screenshot, and `_meta["conxa/fork"] = {step_index, title, message, choices, suggested, unknown, requires_human: true}`. The agent is told to ask the user and not decide. Resume reuses `review_results: {"<i>": {"choice": "<id>"}}`; `_resumeForkStep` validates against the stored choices (bounded re-ask, `REVIEW_RETRY_MAX`), binds `__fork_choice_<i>`, and `runForkAnswer` re-observes the page (the person may have clicked in it themselves → `handled_in_page`). Build Studio's test driver extracts `conxa/fork` from `_meta` only (the prose also contains `resume_from`) and routes it to a person (`_fork_hook` → `waiting_fork` test card); with no hook the test ends at the popup.

**An unrecorded popup is put to the MCP client (EXEC-49, 2026-11-05).** On a run whose caller can reason (effective recovery ceiling ≥ 3, or Build Studio's test with "let AI answer agent steps and unexpected popups" on, which passes `answer_popups`; never a scheduled run), a decision popup nobody recorded is not left alone: the run parks (`agentPopupPause`, the same park as a fork pause) and `fork_pause.js::buildAgentRequest` asks the client to pick one of the popup's own visible buttons, **deciding from the workflow's goal and asking the user in chat when unsure** (`_meta["conxa/fork"].requires_human = false`, `agent: true`). Two entry points: an unknown popup at a fork step, and a plain step whose click was blocked by one (`askAboutBlockingPopup`, after Tier A has refused to dismiss it). Nothing is offered when any button looks irreversible (`fork.js::isIrreversibleLabel`: delete, remove, erase, permanently, pay, buy, purchase, order, checkout, send, submit, publish, transfer, revoke): the run stops. It also stops in a dry run, inside a loop or option body, for a destructive step, and under `unknown_policy: stop`. The answer arrives as `__fork_choice_<i>` (with `__fork_agent_<i>` and, when the step's own action had already run, `__fork_acted_<i>`); `answerBlockingPopup` re-checks the label against the live page, clicks it, confirms the popup closed, then runs the step, or only re-checks its result when it had acted (never twice). Studio answers with `_answer_popup_choice` (metered `ai_credits`, validated against the offered buttons, `__stop__` when unsure). With "let AI answer" off (the default) and a person watching the test, Studio still passes `answer_popups` and puts the popup to that person in the test card (`test_flow.py::fork_hook`, owner decision 2026-11-24, BUILD-117 (4)); its answer carries `review_results[i].by = "person"`, which only changes the wording ("by a person", `__fork_person_<i>`): every rule above still applies. When the step had acted, the park keeps the step's pre-action page (`stateBaseline`) and the resume re-checks the step against it (`__fork_baseline_<i>`), as an unpaused step is checked. Recorded popups are unchanged. Security: SG-23.

**Late popups, loops, option tails (EXEC-49).** After a fork step ends clean or continue, its states stay armed for the next two steps of the same list (`handleLateFork`): a popup the fork lists that opens after the watch window is handled as that state instead of failing the next click as INTERCEPTED (a pause degrades to a stop; never armed in a dry run or inside an option body). The same popup handled more than twice in one run, counted per popup, loop row and called workflow, stops the run (`countSurface`, `surface_loop`). An option may carry `then`: `end` finishes the run successfully on that path, `stop` ends it as "that path is not covered" (see Backend-Schema §3.4j; capability `fork_then`).

**Hardening.** Nothing in the runtime closes a popup nobody recorded or answered: no Escape, no generic close, no learned or nominated button (§10.3, "Popups in the way of a step").

**Author review.** `conversation/clarify.py` asks one `fork` question per un-reviewed popup state (priority 1, so the five-question cap keeps it): each option, "let the person running it choose each time" (`by_input`), "pause and ask me" (`ask_human`), "stop the run". The answer becomes the `set_fork_policy` op → `popup_mutations.set_fork_policy`, the **only** writer of `author_approved` (choosing an option there is the approval; patch_gate permits only `intent`/`semantic_description` on a fork). The LLM may only reword the question's title and text, in the batched `clarify_question_copy` call (handed the popup's own button names as context; the per-popup `fork_question_copy` call was removed in BUILD-55); choices are fixed by code.

**Variant recording ("record the case where the popup does NOT appear").** After the questions, `_flow_offer_variants` posts an optional `fork_variant` card. Recording it uses `cmd_start_recording({variant_of})`: the take is registered in `Workflow.variant_session_ids` and **never** replaces, backs up, or clears the workflow's own recording (start/stop/cancel/empty all have variant branches). `cmd_apply_variant` compares the two takes by rule — no compile, no credit, no model — with `compiler/variant_align.py` (LCS over value-free event signatures): a variant with no popup flips `clean.observed`; a decision popup only the variant saw becomes a new state (`outcome_fork.state_from_dialog`, deterministic clicks); anything else is returned as `unexplained` and **never merged**. Applied as the `apply_variant_observation` mutation on the saved skill, so the author's edits and answers survive.

**Not built (TODO.md).** Native-dialog forks (need the dialog pre-armed before the triggering click, EXEC-29) — a native `alert/confirm` keeps its own `dialog_accept/dismiss` step; insertable forks in Human Edit; learning forks from runtime `fork_unknown` telemetry; counting Tier A dismissals toward the loop guard. (Done in EXEC-49: late popups, loop guard, option tails, agent-answered unrecorded popups, one choice per button in the pre-compile question with replay onto the compiled option, and the post-compile "it shows up every time" answer that flattens a single-state fork into the recorded steps.)

**Tests:** runtime `test_fork.js`, `test_fork_hardening.js`; cloud `test_outcome_fork.py`, `test_set_fork_policy.py`, `test_variant_align.py`, `test_variant_recording_handlers.py`, `test_test_flow.py` (fork pause routing), `test_recorder_observation_passthrough.py`.

## 11.5 App Maps (a learned map of each web app)

**What.** Every compiled workflow teaches Conxa a little about the app it ran on. An *app map* keeps that: **screens** (a host + route such as `/orders/:id`), **actions** (what a person did on a screen and which screen it led to) and **popups** (the decision popups of §11.4, with how often each appeared, how often the same step ran without it, and which option each recording chose), plus which workflow passes through which actions. One map per host and workspace. Phase 1 (Build Studio only, no behavior change) is built; viewer, cloud sync, hints, runtime use and sharing are the later phases tracked as `APP-*` in `TODO.md`.

**It is derived data.** `conxa_core/models/app_graph.py::fold_contributions` merges *contributions* — one per workflow per host, produced by `conxa_compile/app_graph/extract.py::contributions_from_doc` from the **compiled** steps (so the author's review edits are what the map learns). The fold is pure and order-independent; re-compiling a workflow replaces its contribution (no double counting) and deleting one removes it. Files: `data/app_graphs/<workspace>/<host>/contrib/<skill_id>.json` (inputs) and `graph.json` (the fold), written by `conxa_core/storage/app_graph_store.py`.

**Kept current by hooks, not call sites.** `json_store.write_skill`/`delete_skill` notify `conxa_core/storage/skill_hooks.py`; `conxa_compile.app_graph.install_hooks()` (registered at Studio startup) refreshes the maps, so a compile, every editor mutation and every undo is covered. A hook that fails is a warning and never fails the write. `handlers/compile.py` refreshes once more after the workflow points at its skill (the writes happen before that link exists), and `cmd_delete_workflow` removes the workflow's part. `cmd_rebuild_app_graphs` backfills from existing workflows.

**It holds the shape of an app, never its data.** All text enters through `conxa_compile/app_graph/scrub.py`: URLs, emails, quoted spans, file-like words and any word with a digit are removed; control labels longer than five words are dropped; a step bound to a table row (`entity_binding`) keeps no name, and a step bound to an input keeps only the field's own labels (its visible text may be the chosen value). No selectors, DOM, page text or screenshots. Typed values never appear (test: `test_extract_never_puts_a_typed_value_or_file_name_in_the_map`).

**No LLM anywhere in the map.** Screen identity is `sha16(host | route_template(url))` (`compiler/navigation_effects.py::route_template`, same dynamic-segment rule as `generalize_url_pattern`). v1 limitation: single-page apps that keep the URL while the view changes collapse into one screen — the compiled steps carry no page landmarks to split them (`TODO.md` APP-1).

**Sharing with teammates (phase 2).** `conxa-cloud/backend/app/api/app_graph_routes.py` stores contributions per workspace (KV `app_graph__{workspace_id}`, `docs/Backend-Schema.md` §5.0) with shape validation and size/count caps; it never folds. Studio's `services/app_graph_sync.py::sync` pushes contributions whose content hash changed, deletes the ones removed here, and pulls teammates' (a skill id is local to the machine that compiled it, so a teammate's contribution never replaces one built here). `_sync.json` remembers each contribution's last-exchanged hash and origin; a pulled contribution that leaves the cloud is removed here, one built here is never removed because someone else deleted their copy. It runs after a successful publish (best-effort) and via `cmd_sync_app_graphs`.

**Viewer (phase 3).** `renderer/src/pages/AppMapPage.tsx` (route `/app-maps`) reads `list_app_graphs` / `get_app_graph` and draws the graph as plain SVG laid out by `src/lib/appMapLayout.ts` (breadth-first columns from the entry screens; no graph library). Read-only for now. UI: `docs/UI-UX-Brief.md` addendum.

**Warnings from the map (phase 4).** *After a compile:* `app_graph/hints.py::known_popups` finds, step by step (using the extractor's own `walk_doc`, so "the same action" means one thing), decision popups that OTHER workflows met right after the same action in the same app where this skill has no fork; `conversation/clarify.py` turns up to two into a `known_popup` question (priority just below `fork`, fixed wording, two choices). "Yes" runs the `add_known_popup_fork` op → `cmd_add_known_popup_fork` → `popup_mutations.add_known_popup_fork`, which inserts `outcome_fork.fork_from_known_popup`: every option is unrecorded (role+name click scoped to the dialog via `bundle_from_descriptor`, never model-written), `clean.observed` is true because this recording ran without the popup, `from_map: true` so it does not count as an appearance, and the policy is `ask_human` (suggesting the option other recordings chose most) — never `auto`. *While recording:* `RecordingHinter` (called from the recording event hook in `workflow_flow._flow_open_recording`) matches each recorded event to a map Action by screen (host + route) and control label and posts one "Heads up…" line to the conversation per popup per recording. Advisory only: it never changes the recording.

**Runtime use (phase 5).** *Author's standing answer:* `cmd_set_app_popup_policy` (`handlers/app_graph.py`) is the ONLY writer of `Popup.app_policy` and so of its `author_approved`: `auto` on a button (a consequential one also needs `confirm_risky: true`), `ask_human`, `stop`, or clear. Kept in `data/app_graphs/<ws>/<host>/policies.json`, applied on top of every re-fold, edited from the popup panel of the App maps page. *Shipping:* `skill_package_builder` writes `app_knowledge.json` into each skill (`app_graph/knowledge.py`) — decision popups only, for the hosts the skill visits (cap 40 per host), with title/buttons/message words/container, each button's role and the policy; **no screens, actions, workflow names or paths**. It rides in the pack's code files (`_CODE_FILES` in `skillpack_update_routes.py`, `release_diff._SKILL_FILES`), so it activates atomically with the skill version and only changes when the skill is published again; an absent, malformed, oversized or newer-schema file is simply "no extra knowledge" (`runtime/app/app_knowledge.js::load`). *At run time:* when `run.js::runForkStep` meets a dialog none of its own states recognise, `app_knowledge.lookupPopup` (the fork matcher: every known button present, compatible title, ambiguity is no match) looks it up on the page's host. A known popup follows `decideKnown`: `auto` clicks the named button only if it is visible and — when the map says it is consequential — only if the author approved it; no policy or a missing button leaves the popup alone and the run continues, an unapproved risky button stops the run, and only `ask_human` **pauses for a person** (the pause lists the popup's real visible buttons with their risk and suggests the one other workflows chose most; the run-time answer is still only ever one of those buttons); `stop` stops; inside a repeated step a pause becomes a stop. The RT-9 destructive guard and dry-run apply to the click exactly as they do to a fork option. Telemetry `fork_decided` has `src: "app_policy"` and `st: "map:<popup id>"`. *Not changed:* the Tier 1 ladder (`cascade.js`) still refuses to dismiss any decision dialog; mapping consent/dismissable popups to give it a known close button is TODO APP-1.

**Closing the loop (phase 6).** The runtime reports what it could not place: `run.js::emitAppObs` sends telemetry `app_obs` when a fork meets a popup none of its states recognise, and when a decision popup blocked a click and the Tier 1 ladder left it alone (`primaryErr.decisionDialog`). The payload (`app_knowledge.js::observation`) is host, route, <=8 title words, <=6 button labels and whether the shipped map knew it — scrubbed by `runtime/app/scrub.js`, which must agree with `app_graph/scrub.py` on every case in `runtime/test/fixtures/scrub_cases.json` (both sides run that file). A button label that needed any scrubbing is dropped whole, and the popup's message never leaves the machine (`docs/Security.md` SG-20). The cloud counts these per popup shape over the workspace's own visible runs on read (`GET /api/v1/app-graphs/{app}/field`, drift-queue plan gate, nothing written back); `cmd_sync_app_graphs` then pulls them (`services/app_graph_sync.py::pull_field`) and `app_graph/field.py` stores them in `field.json`: a row matching a covered popup raises its `field_seen`, any other becomes a **field-only popup** ("seen in real runs, not in any workflow") with button roles from the compiler's consequential-word list, which ships in `app_knowledge.json` and can get a policy like any other. Publishing stays the only path to runtimes.

**Paused 2026-12-05.** Usage reports carry no page content: `tracker.js::reportFields` drops the popup's host, route, title words and button labels, so the cloud counts no popup shapes until a company permission to send them exists (LF-9).

**App name in the list.** `list_skills` carries an `app` field: the host of the skill's start address (`app_knowledge.js::appOfManifest`). Screens, paths and per-workflow routes are not shipped: they are the author's data and the runtime has no use for them; the shipped map slice stays popups-only.

**Sharing across customers (phase 8) is not built.** It needs an explicit opt-in, a k-anonymity threshold across workspaces and a `docs/Security.md` re-review (SG-20 must be revisited first); design in `TODO.md` APP-1. Until then every map, every field count and every policy is private to one workspace.

**Tests:** cloud `test_app_graph.py`, `test_app_graph_routes.py`, `test_app_graph_sync.py`, `test_app_graph_hints.py`, `test_app_graph_knowledge.py`, `test_app_graph_field.py`; runtime `test_app_knowledge.js`, `test_scrub.js`; Studio `test/appMapLayout.test.mjs` (`npm run test:app-map`).

## 11.6 Wait, Clipboard and Call-Workflow Steps (2026-10-30)

Three step kinds are authored like `handover` (§11.4: no selector,
no recovery block, config in `value` plus top-level fields; see `docs/Backend-Schema.md` §3) and each is gated by
an app-layer capability so an older engine refuses the pack.

**`wait_until`** (`handlers.js`). Waits for something that happens on its own: an element shows or goes
(`page.waitForSelector`), text shows, the address contains a fragment, or the page reaches `load` /
`domcontentloaded` / `networkidle`. Events only, never a clock time: one wait is clamped to 120 s because a whole
MCP call is cut off at about 210 s (`EXECUTION_DEADLINE_MS`). A timeout is a plain, non-retryable failure naming
what was waited for, unless `on_timeout` is `continue`. Waiting for a download stays with `download_observed`.
A wait of minutes or hours (or until a time of day) is not built; that belongs to the scheduler.

**`clipboard_write` / `clipboard_read`** (`handlers.js`). Use the browser's `navigator.clipboard` on a secure
(https) page in front; permission is granted per origin just in time. Every call goes through the page-eval
deadline seam (`page_eval.js`). **The browser clipboard is the computer's clipboard:** text written stays there
until something replaces it, and a read can see anything the person copied. So a read binds into the run's
inputs only (`declaredOutputNames(steps, true)` lets it survive a pause, but `collectOutputs` never reports it),
no error message contains clipboard text, and an empty clipboard fails the step. See `docs/Security.md` SG-22.
The OS-wide clipboard outside the browser is deliberately not covered.

**`call_workflow`** (`call_workflow.js`, `run.js::runCallWorkflowStep`). Runs another installed workflow's steps
in the middle of this one, through the same `executeOneStep` (tabs, Tier A recovery, GATE/VERIFY, dry-run).
- *Before the run starts* (`server.js`, per requested skill): every callee is loaded and checked, so a bad call
  is a refusal and not a surprise. Installed and intact; installed version equals the pinned `call.version`;
  no circle and at most `MAX_CALL_DEPTH` (3) levels; no `agent_span` / `handover` / `outcome_fork` inside it;
  inputs and results match what it declares. The callee's host joins the platform lock and its slug the policy
  gate (`_withCallees`).
- *Scope.* The callee sees only the inputs handed to it, its declared defaults and this run's download
  bindings; the caller gets back only the results the call asks for, under the names it chose. `state.inputs`
  is emptied and refilled in place and restored in `finally`.
- *Failure.* A failure inside a called workflow is final: its message is prefixed with the workflow's name and
  it carries no `failedAt`, so there is no resume point (a resume would repeat work already done) and no
  agent-recovery round trip (those address top-level steps). Tier A recovery of each callee step still runs. A
  mid-run sign-in expiry inside a callee is reported as a plain failure, not auto-retried.
- *Guards.* `state.loopDepth` is raised for the call, so the Studio destructive-step guard fails closed inside a
  call exactly as it does inside a loop.
- *Version pin.* At build (`call_workflow_pin.py`, from `_write_skill_packs_format`) each call is stamped with
  the version of the workflow it calls (built in the same call, or read from an earlier build). Rebuilding the
  callee alone changes its version and makes the caller refuse until it is rebuilt: deliberate.
- *Telemetry.* `call_start`, `call_done`; the callee's steps are counted under the caller.

## 11.7 Agent Span (Engine v2 C4, 2026-11-06: Browser-Use style; absorbed `ai_review`)

An author-placed span the caller's AI agent carries out one action at a time. The program that started the run is the
brain: the runtime parks the run, sends what it sees, executes the ONE action the client returns, and repeats (Build
Studio's test uses its own model, metered, in the client's place). Like `handover` it has no selector, never reaches
`executeStep`/`HANDLERS` or the Tier 1-4 recovery cascade, and never touches `recovery_stage.js` or `retry_budget.js`.
It is not a violation of "Tier A costs zero tokens" for the same reason `handover` is not a recovery step: it is
explicit, editor-visible and author-placed, and it sits outside every selector/a11y resolution path. A skill with a
span is no longer zero-token on every run, so its manifest carries `uses_agent: true` and `create_schedule` refuses it
(a confirm-only question too; the refusal says which of the two it is, `run.js::scheduleRefusal`).

**Step.** `value` is the goal (`{{input}}` is filled from the run's inputs); top-level fields:
`agent_span_allowed` (a subset of `click`, `fill`, `select`, `scroll`, `send_keys`, `navigate`, `go_back`, `open_tab`,
`switch_tab`, `close_tab`; `done`, `give_up`, `wait` and `read_text` are always available; an empty list plus an answer
schema is a plain question), `agent_span_until` (optional: `text_present`, `text_absent`, `url_pattern`, `url_changed`
or `state_changed`, never a selector), `agent_span_budget` (`actions` 1-100, default 25; `seconds` 10-1800, default
600), `agent_span_on_budget` (`fail`), and the answer: `agent_span_answer_schema`, `agent_span_output_name`,
`agent_span_on_failure` (`abort` / `use_default` / `continue`), `agent_span_default_value`, `agent_span_attach`.
The packager writes `goal`, `allowed`, `until?`, `budget`, `on_budget`, `answer?: {schema, output_name?, on_failure,
default_value?}`, `attach?`; a span with no goal, or with neither an allowed action nor an answer schema, is dropped at
build with a warning (a new span starts with a blank goal, so an unwritten one is dropped, never shipped with
placeholder text). `patch_gate.py` refuses `run_if` and `recovery` on a span, refuses a free-form span directly
before a destructive step and a destructive step directly after one, refuses a `run_if` on a destructive step that
reads a free-form span answer (`destructive_step_cannot_be_gated_by_span_answer`), and refuses editing a confirm-only
span into a free-form one in front of a destructive step (`confirmation_guards_a_destructive_step`). A **confirm-only
question** (no allowed actions, answer schema exactly `{confirmed: boolean (only true)}`, `on_failure: abort`;
`patch_gate.is_confirm_only_span`) is the one span that may sit right before a step that cannot be undone: it can only
gate whether that step runs. Clarify's "a person confirms before sending" inserts one
(`workflow_mutations.insert_step_after(..., confirm_only=True)`). **Order rule on every path (WF-13).** The adjacency
rule is one function, `patch_gate.span_before_irreversible` / `check_step_order` ("destructive" is `_is_destructive`:
the compiler's `consequence` label or `judged_irreversible`, unsure counts as cannot-be-undone). Every structural
change runs it on the resulting step list: insert, move (Human Edit drag and chat `move_step`), delete (removing the
step between them), a re-recorded splice and a popup flattened into its steps (`workflow_mutations.py`). All codes for
it read one sentence (`patch_wording.SPAN_BEFORE_IRREVERSIBLE`); a refused command writes nothing and pushes no undo
entry. The build refuses a document saved that way (`_build_workflow_from_saved_skill`, also when a dropped unfinished
step closed the gap), and `run.js::spanBeforeIrreversible` refuses such a pack before any step runs
(`step_fail` `agent_span_before_irreversible`). A span's answer (`<name>`, `<name>_<field>`) and an extract or
clipboard-read name are filled by the run: they are never declared as inputs (`input_mutations.run_produced_names`),
and the packager drops one an older edit declared.

**Run.** `run.js` skips a span whose `until` already holds and that wants no answer (zero actions). It fails closed in a
dry run (withheld, listed), on a scheduled run (`ctx.agentSpans === false`), and inside a loop, option or called
workflow (so a loop-body span never runs, let alone counts). **Span limit (WF-13, owner decision 2026-11-20):** one run
starts at most `MAX_AGENT_SPANS_PER_RUN` (5, `run.js`; Studio mirrors it in `patch_gate.py`) free spans. Spans run only
at the top level and once each, so the count is the span's place among the plan's free spans; a confirm-only question
is a person's yes and never counts (and is never refused by it). The free span over the limit does not start: the run
ends before it with `step_fail` `agent_span_limit` and one plain sentence ("This workflow uses the AI agent more than 5
times in one run…"); a refused span is never parked for Tier B recovery (`agentSpanRefused`). The Studio test says it
up front (`test_flow.py::_agent_span_notice`, with any unfinished span the build will leave out) and the failed card
reads the same in plain words (`failure_summary.py`). Otherwise it parks (`spanStepIndex`) and `agent_span.js::buildSpanRequest` returns the goal, the allowed
actions, the budget left, the **workflow context** (skill name, the run's inputs with secret-looking names shown as
`(hidden)`, the steps already done and those still to come, the agent's own recent actions), the **tab list**, the
numbered list of visible interactive elements (up to 150; each carries `in_dialog`), any text it asked to read, any
attached files, and a screenshot. Page text, element labels, read text and files are framed as untrusted data. The
agent answers with `execute_skill` `resume_from: <i>` and `span_actions: {"<i>": {kind, ...}}`: `click`/`fill`/`select`
(`candidate_index`, `value`), `scroll`, `send_keys` (Enter, Tab, Escape, arrows, PageUp/Down, Home, End, Backspace),
`navigate`/`open_tab` (`url`), `go_back`, `switch_tab`/`close_tab` (`tab`), `wait` (seconds), `read_text`, `done`
(with `answer` when the step has a schema), or `{status: "give_up"}`. The runtime refuses, without spending budget, an
action the step does not allow, a number not in the list it just sent, a disabled element, a password / file /
hidden field, a URL that is not http(s), a tab that is not in the list, closing the start tab, and `done` while the
author's `until` does not hold. A click (or Enter on a focused control) whose label looks irreversible
(`fork.js::isIrreversibleLabel`) is refused with `needs_user_confirmation` until the same action is sent again with
`user_confirmed: true`; the request tells the agent to ask the person in the chat first, and such a refusal does not
count toward the refusal limit (after the fourth ordinary refusal, or the seventh confirm request, the span fails).
There is no host rule and no popup stop: a decision popup is announced in the request and its buttons are ordinary
elements. A span with an answer ends only on `done` with an answer that matches the schema (bounded re-ask, then
`on_failure`); one without ends on `done`, or when `until` holds after an action. Tabs the span opened are tracked and
closed when it ends and the start tab comes back to the front, so the recorded steps after it still run on the tab
they were recorded on. The answer is bound under `answer.output_name`, and each plain field also as
`<output_name>_<field>` (`run.js::flattenAnswer`); later steps use `{{x_field}}` and `run_if` reads it, so a question
span followed by `run_if` steps is the if/else; a named answer is reported in the run's `outputs` like an `extract`.
The failure codes are `agent_span_exhausted`, `_gave_up`, `_refused_too_often`, `_unconfirmed` (the ending is `state_changed` and only new words came: the agent is not sent on, as it could do the work twice), `_answer_invalid`, `_page_closed`;
refusals before a span starts are `agent_span_inside_loop`, `_no_agent`, `_limit`, `_before_irreversible`.
Telemetry: `span_start`, `span_action`, `span_done`. A span inside a `for_each` fails closed, as before
(the old `ai_review` loop placement is not carried over; see TODO.md).

**Studio test.** With "let AI answer" on, `handlers/workflows.py::_answer_agent_span` stands in for the agent through
the metered proxy (task `agent_span`); `check_span_answer` holds each answer to what the runtime accepts, counts
refusals in the model ledger, and drops any `user_confirmed` the model sets. A confirm-only question goes to a person
(`_review_hook`; a yes also releases the test guard in the same resume), and so does a `needs_user_confirmation`
request ("The agent wants to do something that can't be undone: <label>. Allow it?"); the action is then resent with
`user_confirmed: true`. With "let AI answer" off the test ends at the span ("passed up to here"). The runtime's
span limit (above) applies to the test as to any run; each span also has its own budget, and the stand-in may spend at
most `_MAX_AGENT_SPAN_ROUNDS` (100) rounds across one test run (`_MAX_PAUSES` = 5 counts popup decisions only). A span that ends unfinished is shown
with its reason in plain words (`failure_summary.py`: gave up + the agent's one-line why, ran out of actions or time,
kept trying what is not allowed, no usable answer). The capability
`agent_span_v2` in `runtime/app/version.json` and `manifest.required_capabilities` makes an older engine refuse the
pack. The popup-choice stand-in uses the separate LLM task `popup_choice`.

**Risk.** A span can leave the recorded site with the person's signed-in browser; see `docs/Security.md` SG-24.
