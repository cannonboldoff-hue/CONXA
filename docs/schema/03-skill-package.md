# 3. Skill Package Schema

Source: `packages/conxa-core/conxa_core/models/skill_spec.py`

## 3.0 Contract vs. Executor Boundary (ARCH-3)

Conxa's durable position is owning the governance layer *above* whichever execution
technology actually runs a step — browser replay today, a graduated API connector (PROD-7)
or a computer-use agent later. That only holds if executor assumptions don't quietly leak
into the skill format while the schema is still cheap to change. Every field in `skill_spec.py`
is tagged in code and below as one of:

| Tag | Meaning |
|---|---|
| **contract** | Executor-independent. Describes *what* the step does and *how success is judged* — must survive a swap to a non-browser executor unchanged. |
| **executor** | Browser-replay implementation detail — Playwright selector grammar, DOM/iframe/shadow-DOM structure, hover chains. Free to change per executor backend. |
| **mixed** | The class holds both; sub-fields are tagged individually below. |

| Class | Contract fields | Executor fields |
|---|---|---|
| `SkillMeta` | `id`, `version`, `title`, `created_at`, `source_session_id`, `compiler_policy_version`, `compiler_policy_hash`, `visited_hosts`, `compensation_skill` (PROD-3-DRYRUN) | `required_runtime`, `structural_fingerprint`, `environment` (EXEC-36) |
| `SkillPolicies` | all | — |
| `RecoveryBlock` | `intent`, `final_intent`, `strategies`, `confidence_threshold`, `max_attempts`, `require_diverse_attempts` | `anchors` |
| `Assertion` | all | — |
| `ValidationBlock` | `assertions` | `wait_for`, `success_conditions` (legacy) |
| `DecisionPolicy` | all | — |
| `ElementFingerprint` | all | — |
| `IdentitySignal` | — | all (Playwright grammar) |
| `FrameFingerprint` | — | all |
| `ShadowHost` | — | all |
| `IdentityBundle` | `fingerprint`, `stable_hash`, `destructive` | `signals`, `frame_chain`, `shadow_path`, `compat_fingerprint`, `guid_like_attrs` |
| `HandlerHints` | — | all |
| `EntityBinding` (PROD-3) | `identifier`, `source`, `confirmed` | `container_selector` |
| `SkillStep` | `action`, `intent`, `url`, `value`, `input_binding`, `validation`, `recovery`, `confidence_protocol`, `decision_policy`, `semantic_description`, `phase`, `optional_hint`, `consequence` | `frame`, `tab`, `target`, `identity_bundle`\*, `handler_hints`, `signals`, `state`, `compiled_selectors`, `snapshot_ref`, `snapshot_dom_hash` |
| `SkillStep.branch` | — (mixed today; see below) | — |
| `SkillStep.entity_binding` | — (mixed today; see `EntityBinding` row) | — |
| `SkillStep.for_each` (EXEC-38) | `as`, `max_iterations`, `on_row_error` | `rows.container_selector` XOR `items` XOR `items_rows` (+ `columns`, EXEC-60) |
| `WorkflowIntentGraph` / `WorkflowIntentStep` | all | — |
| `SkillPackage` | `meta`, `inputs`, `policies`, `llm`, `intent_graph`, `compile_report` | — |

\* `identity_bundle` is itself mixed — see the `IdentityBundle` row.

**`SkillStep.branch` (EXEC-1)** is the one place today's schema still leaks executor detail
into what should be contract terms: its `if_present`/`try_dismiss`/`wait_for_one_of` payloads
carry raw selector strings and nested raw-dict steps (§3.4c). New branch primitives should
define the *condition* itself in contract terms (e.g. "an interstitial matching this identity
is present") and keep browser-specific evaluation strictly on the executor side — this is the
gate EXEC-1's schema work must pass before it ships.

**Review rule going forward:** any new field added to `skill_spec.py` must be tagged
`[contract]`/`[executor]`/`[mixed]` in its own comment at the point of introduction, and this
table updated in the same change. A field with no tag is a review-blocking omission, not an
acceptable default.

## 3.1 SkillPackage (top-level)

```python
class SkillPackage(BaseModel):
    meta: SkillMeta
    inputs: list[dict]         # Parameterizable inputs schema
    skills: list[SkillBlock]   # Currently always 1 block per workflow
    policies: SkillPolicies
    llm: dict                  # LLM config hints
    intent_graph: WorkflowIntentGraph
    compile_report: dict       # Required: {status, steps_total, min_confidence, 
                               #            llm_router_stats, steps, degraded?}
                               # `degraded` (2026-09-14): list of {pass, reason, detail} —
                               # present only when an optional pass (second opinion, vision-
                               # anchor prefetch) genuinely failed rather than being cleanly
                               # disabled or finding nothing. Its presence forces `status` to
                               # at least "review_needed", even when every step's own
                               # selector confidence would otherwise read "ok". See
                               # compiler/build_report.py::_build_compile_report.
```

Each entry in `inputs` is validated against `SkillInputVariable` (`conxa-builder/python/conxa_compile/editor/dto.py`):

```python
class SkillInputVariable(BaseModel):
    id: str                    # letter-led, alnum + underscore — must match {{id}} grammar
    label: str = ""
    type: Literal["text", "select", "date", "multiselect", "rows"] = "text"
                               # "rows" (EXEC-60) is a table for a `for_each` loop: `columns` (1-12 unique
                               # names) is required for it and refused for every other type. Packaged as
                               # a JSON-Schema array of objects (`columns` kept alongside `items`).
                               # "date" (2026-08-30) is editor-level sugar over a plain string —
                               # the packaged input row's own `type` stays JSON-Schema "string"
                               # (every MCP client's expectation), with `format: "date"`/
                               # `"date-time"` alongside it telling the agent what shape to send
                               # (skill_package_builder_saved_skill.py). Auto-declared with this
                               # type + the recorded date as `default` for any date_pick step's
                               # binding (workflow_mutations.py; see HandlerHints §3.4b).
                               # "multiselect" (2026-08-31) is select's multi-valued sibling — a
                               # recorded checkbox group ("pick all that apply"). The packaged row
                               # emits JSON-Schema `type: "array"` with an enum'd `items` instead
                               # of `select`'s top-level `enum`; `default` is still one flat
                               # comma-joined string on disk (split back into an array only at
                               # packaging time), matching every other input type's on-disk shape.
    default: str | None = None
    options: list[str] = []    # required (non-empty) when type in {"select", "multiselect"}
    pattern: str | None = None
    sensitive: bool = False    # redacts the value from saved test history; feeds the shipped
                               # bundle's inferred auth type (password/api-key/none)
    optional: bool = False     # the skill may run without this value. A value with `default`
                               # set is always effectively optional regardless of this flag.
```

**Multiple-choice auto-declared inputs** (2026-08-31). A recorded radio/checkbox group, native
`<select>`, or ARIA radiogroup/listbox widget auto-declares as `type: "select"` (or
`"multiselect"` for a checkbox group) with `options` set to every recorded option's LABEL (never
its raw HTML `value`, which is often library-internal and meaningless to an agent) and `default`
set to whatever was picked while recording — see `input_mutations.py::_choice_specs` and
`compiler/choice.py`, and `docs/TRD.md`'s multiple-choice entry for the full compile/replay design
this closes (recording a gender radio group used to auto-declare `{{male}}`, named after the
recorded answer, instead of `{{gender}}`, named after the question).

`optional` is excluded from the packaged manifest's `inputs_required` (`skill_package_builder_output.py::_compute_inputs_required`), which is what the runtime's pre-execution gate and the MCP tool's `inputSchema.required` both read (`runtime/server.js`).

**Auto-declared inputs.** Any `{{placeholder}}` present in the execution steps but absent from the declared input list is appended automatically at package time. One is special-cased: **every upload step binds to `file_path`**, regardless of the picker element's label — a recording can only ever capture a file's *name*, never a path, so the real path must arrive as a runtime input. Its description is enriched with the recorded example filename (`"Path to the file to upload (e.g. invoice.pdf)"`) so an agent calling `get_skill_inputs` knows a real on-disk path is expected rather than a filename. The description also states that a **folder path** may be given when the page's upload control accepts more than one file — the runtime expands a directory into every file directly inside it, which is how a batch upload of 20 or 200 documents is driven without enumerating each file. It does not claim how many files the control accepts: that is a property of the live page (`multiple`), so the runtime asks the element at replay time and refuses a folder aimed at a single-file control with a clear message. See `docs/TRD.md` §10.4.

## 3.2 SkillMeta

```python
class SkillMeta(BaseModel):
    id: str                    # "skill_{session_id}"
    version: int               # Monotonically increasing
    title: str                 # Human-readable workflow name
    created_at: str            # ISO timestamp
    source_session_id: str | None
    compiler_policy_version: str
    compiler_policy_hash: str
    structural_fingerprint: dict  # Hash of first 3 steps' landmark selectors
                                  # Used for drift detection. {landmarks, landmark_count,
                                  # label_landmarks?: [{label_text, tag}] (captioned form
                                  # boxes; absent when none, ignored by older runtimes)}
    environment: dict             # EXEC-36: recording browser's locale, timezone, viewport,
                                  # device_pixel_ratio, date_format_sample, platform — captured
                                  # once at session start (recorder/session.py). Compared
                                  # against the replay environment at run start
                                  # (runtime/app/env_match.js) to WARN, never block, on a
                                  # material mismatch. Empty dict = unknown, never a mismatch.
    compensation_skill: str        # PROD-3-DRYRUN layer 5: sibling skill slug the runtime
                                  # OFFERS (never auto-runs) after a mid-run failure that
                                  # happened after a destructive step already executed. Empty
                                  # when no compensation workflow is linked.
    visited_hosts: list[str]      # Every hostname the recording actually navigated to
                                  # (main frame + any tab opened during recording), lowercase,
                                  # deduped. Feeds unclaimed_hosts (§2.2) and the group
                                  # page's platform chips, so a workflow that starts in one
                                  # group app but links into a sibling mid-recording shows
                                  # both. Empty on skills compiled
                                  # before this field existed.
```

## 3.3 SkillStep

```python
class SkillStep(BaseModel):
    step_id: str               # The step's own identity, written once, never recomputed (BUILD-104 (1),
                                # conxa_core/models/step_identity.py). A fresh compile gives `rec<seq>` (the
                                # recorder's event number); a saved skill from before the field has each
                                # step's old derived key (`<stable_hash>#<n>`) frozen into it on its first
                                # write (`write_skill`), so every stored key keeps resolving. Steps inside
                                # a branch / loop / fork option get `<parent id>/<path>[i]`. `step_key()`
                                # returns it; only a step with no id still yields the old derived key.
    action: str | dict         # Action type + params
    intent: str                # "Click the Submit button"
    url: str                   # Expected URL for this step
    frame: dict                # Iframe chain structural marker (url/url_pattern per level)
    tab: dict                  # {id, index, opened_by, opener_tab} — empty means tab_0, the
                                # initial page. Runtime resolves it per step: TRD §10.2
    target: dict               # Raw recorded target element data
    identity_bundle: IdentityBundle          # REQUIRED — single source of element identity (see §3.4a)
    handler_hints: HandlerHints              # hover_chain, virtualization (see §3.4b)
    signals: dict              # Additional DOM signals
    state: dict                # Page state at recording time
    value: Any                 # Input value (may be {{variable}})
    input_binding: str | None  # Input variable name if parameterized
    validation: ValidationBlock
    recovery: RecoveryBlock
    confidence_protocol: dict
    decision_policy: DecisionPolicy
    compiled_selectors: list[str]  # Ranked CSS/XPath selectors (T1 recovery)
    semantic_description: str      # "First Name input in Add Person dialog"
    phase: str                     # login|navigate|act|verify|cleanup, or "" — written by the
                                   # second opinion (§3.9); nothing downstream reads it yet
    snapshot_ref: str              # DOM snapshot blob reference
    snapshot_dom_hash: str         # For cross-compilation cache lookup
    branch: dict                   # Conditional/branch payload — empty for ordinary steps (§3.4c)
    optional_hint: dict | None     # Recorder-observed "might be optional" flag (§3.4d)
    for_each: dict                 # EXEC-38 iteration payload — empty for ordinary steps (§3.4i)
```

> **Single identity object (cutover):** `element_fingerprint` is no longer a top-level
> `SkillStep` field — it lives **inside** `IdentityBundle.fingerprint` (§3.4a). `identity_bundle`
> is required; the runtime resolves the primary target through `identity_bundle.signals` (no legacy
> `compiled_selectors` primary path), and frame roots are driven solely by
> `identity_bundle.frame_chain`. Packs compiled before this change must be recompiled.

## 3.4 ElementFingerprint

The stable element identity used to score DOM candidates at runtime (carried as
`IdentityBundle.fingerprint`):

```python
class ElementFingerprint(BaseModel):
    role: str          # ARIA role
    tag: str           # HTML tag
    inner_text: str    # Visible text (max 120 chars)
    aria_label: str
    name: str          # form field name attribute
    placeholder: str
    label_text: str    # Associated <label> text — a real accessible name ONLY for
                       # input/select/textarea (see accessible-name note below)
    alt: str           # <img> accessible name
    title: str         # generic accessible-name fallback
    data_testid: str   # data-testid attribute (highest stability)
    input_type: str    # for <input> elements
    css_class_tokens: list[str]   # Stable class tokens only
    anchor_phrases: list[str]     # Relational context phrases
    position_hint: dict           # {x: 0.0-1.0, y: 0.0-1.0}
```

**Accessible-name precedence.** The name used for `internal:role=…[name=…]` signals and for
candidate scoring at replay is `aria_label → name → alt → title → inner_text → placeholder`,
with `label_text` appended **only** for form controls (tag or role in
input/select/textarea/textbox/searchbox/combobox/listbox/spinbutton/checkbox/radio). For every
other element `label_text` holds the recorder's last-resort "nearest surrounding text", which
names a neighbour rather than the element — using it produced role selectors that matched
nothing at replay. An element with no accessible name gets no role signal and resolves
structurally instead. Implemented once per side and kept in lockstep:
`identity_bundle.py::_accessible_name`, `resolver.js::scoreCandidate`,
`cascade.js::a11yRecoveryName`. See `docs/TRD.md` §11.3.

## 3.4a IdentityBundle (Final Selector Architecture)

The durability-ranked, orthogonality-deduplicated element identity used by the pure runtime
resolver. Retained alongside `ElementFingerprint` for backward compatibility.

```python
class IdentitySignal(BaseModel):
    engine: str                # testid | role | aria | text | relational | css-id | css-structural | xpath
    selector: str              # Playwright native grammar (internal:role=…, internal:testid=…)
    durability: float          # 0.0–1.0, base_durability(engine) × survival_prior × stability_adj
    orthogonality_class: str   # test-contract | semantic-aria | visible-text | spatial-anchor | structural
    unique_at_compile: bool    # matched exactly 1 node in recorded DOM
    source: str                # compiler | llm | input_bound

class FrameFingerprint(BaseModel):
    signals: list[IdentitySignal]   # durability-ranked per frame level
    url: str
    url_pattern: str

class ShadowHost(BaseModel):
    host: str                  # CSS selector of the shadow host
    mode: str                  # "open" | "closed"

class IdentityBundle(BaseModel):
    signals: list[IdentitySignal]        # durability-ordered, ≤1 per orthogonality class
    fingerprint: ElementFingerprint      # the resolver's scoring oracle (recorded element attrs)
    stable_hash: str                     # SHA256(tag_path + static attrs + AX name), dynamic classes stripped
    frame_chain: list[FrameFingerprint]  # sole frame-resolution source (durability-ranked per level)
    shadow_path: list[ShadowHost]
    compat_fingerprint: str              # app-version indicators
    guid_like_attrs: list[str]
    destructive: bool
```

## 3.4b HandlerHints

```python
class HandlerHints(BaseModel):
    hover_chain: list[IdentitySignal]    # elements to hover before acting (menu reveals)
    virtualized_container: str           # scroll container selector for virtualized rows —
                                          # "" is the common case. Populated at compile time
                                          # (2026-09-12, BUILD-30) by
                                          # compiler/virtualized.py::detect_virtualized_container
                                          # from the recorded ancestor chain: a known
                                          # virtualization-library class marker, an inline
                                          # overflow+fixed-height scroll style, or (corroborating
                                          # only) an aria-rowcount/aria-setsize overcount.
                                          # Read at runtime by
                                          # resolution.js::maybeScrollForVirtualization, which
                                          # also falls back to entity_binding.container_selector
                                          # for a skill compiled before this field existed, and
                                          # to the page's dominant scrollable element for a
                                          # compiled choice/dropdown-kind control with neither —
                                          # see TRD.md §11.5.
    allow_forced_action: bool
    control_kind: str = ""               # "" = dispatch by action type alone (every action but
                                          # the two below); "date_picker" was the first populated
                                          # value (2026-08-30) — see date_picker dict, next.
                                          # "choice" (2026-08-31) is the second — see choice dict,
                                          # below date_picker.
    date_picker: dict = {}               # set only when control_kind == "date_picker" (a custom
                                          # calendar widget's click run collapsed into one
                                          # date_pick step, compiler/date_picker.py): open/grid/
                                          # header/prev/next/cell selectors, cell_attr (which DOM
                                          # attribute the day was parsed from — "" means an
                                          # aria-label/title sentence, so the runtime falls back to
                                          # an exact-day-text match), display_format (best-effort
                                          # "MM/DD/YYYY"-shaped guess), kind ("single"|"range"|
                                          # "datetime"|"text_field" -- text_field: a plain text
                                          # field a date was TYPED into, no control_kind, display_format
                                          # is exact (DD/MM/YYYY, MMM D, YYYY, ...), compiler/
                                          # date_format.py), strategy ("typed_first"|"grid_only"),
                                          # role ("range_start"|"range_end", ranges only),
                                          # year_select/month_select (selectors for a widget's
                                          # native year/month <select> dropdowns — react-datepicker
                                          # showMonthDropdown mode and equivalents, 2026-08-30 —
                                          # driven via selectOption({label}) in place of the
                                          # click-nav loop when present), recorded_value (the
                                          # picked ISO date/datetime — seeds the auto-declared
                                          # input's default, never used at replay). No compile-
                                          # time value_equals is emitted against the field
                                          # (2026-09-01 — the field's display formatting is only
                                          # knowable at replay); the runtime's format-aware
                                          # readback (handlers.js, throws on mismatch) is the
                                          # enforced post-condition instead. See docs/TRD.md
                                          # §7.1's date-picker paragraph.
    choice: dict = {}                    # set only when control_kind == "choice" (a multiple-
                                          # choice control — radio/checkbox group, native <select>,
                                          # ARIA radiogroup/listbox — compiler/choice.py, 2026-08-31):
                                          # kind ("radio"|"checkbox"|"select"|"aria_radio"|
                                          # "aria_listbox"), multi (bool — true only for a checkbox
                                          # group), group_key/group_label (the GROUP's identity —
                                          # never one option's), options (every recorded member as
                                          # {value, label, selector}), recorded_label (single-shot
                                          # kinds) or recorded_values (checkbox groups — the final
                                          # checked set, absolute not relative). See docs/TRD.md's
                                          # multiple-choice paragraph.
```

## 3.4c Conditional / Branch Steps (EXEC-1)

`SkillStep.branch` (`dict`, empty for ordinary linear steps) holds the payload for the three
conditional/branch action kinds — `if_present`, `try_dismiss`, `wait_for_one_of`. See
`docs/TRD.md` §12.1 for runtime execution semantics (best-effort, never enters recovery).

| `action` | `branch` keys | Probe target |
|---|---|---|
| `if_present` | `steps` (nested SkillStep dicts), `timeout_ms` | `SkillStep.target`/`identity_bundle` (the step's own) |
| `try_dismiss` | `candidates` (selector strings), `timeout_ms`, `popup` (fingerprint of the popup it may close, 64 hex) | each candidate, in order |
| `wait_for_one_of` | `options` (`[{selector, steps?}]`), `timeout_ms`, `required` | each option's `selector` |

Nested `steps` entries are raw dicts in the same shape as a saved `SkillStep`
(`action`/`target`/`identity_bundle`/`branch`/...) — `skill_package_builder_saved_skill.py`'s
`_saved_step_to_execution_step` recursively serializes each one into the flat runtime step
shape below.

**On-disk `execution.json` shape** (what `runtime/run.js` actually consumes — flat, `type` not
`action`):

```json
{ "type": "if_present", "selector": ".cookie-banner", "timeout_ms": 1500,
  "steps": [ { "type": "click", "selector": "#accept-cookies" } ] }

{ "type": "try_dismiss", "timeout_ms": 1000,
  "candidates": [ "#accept-cookies", ".cookie .accept", "[aria-label='Close']" ] }

{ "type": "wait_for_one_of", "timeout_ms": 8000, "required": true,
  "options": [
    { "selector": "#mfa-code", "steps": [ { "type": "fill", "selector": "#mfa-code", "value": "{{otp}}" } ] },
    { "selector": "#dashboard" }
  ] }
```

A probe may carry `identity_bundle` instead of a bare `selector`; the runtime's `probePresent`
resolves either. See `runtime/test/gate-skill/skill-pack/gate/gate-skill/execution.json` for a
working `if_present` fixture exercised by the CI execution gate.

**Editor authoring (2026-07-10):** `if_present`/`try_dismiss`/`wait_for_one_of` are now
insertable from Human Edit. `if_present`'s nested `steps` body is fully editable — structural
edits (add/remove/reorder) go through `insert_branch_step`/`delete_branch_step`/
`reorder_branch_steps` (`conxa_compile/editor/workflow_mutations.py`), while per-field edits on a
nested step reuse `cmd_patch_step` with an optional `path` parameter (e.g. `"branch.steps[1]"`)
that addresses the nested dict inside `branch.steps` instead of a top-level step. Nested steps
cannot patch `recovery`/`validation` (branch bodies never enter Tier A/B recovery, so those
blocks are meaningless there — enforced by `patch_gate.py::validate_editor_patch`'s
`in_branch_body` flag). `try_dismiss`/`wait_for_one_of` accept a normal `branch` key patch
(candidates/options, quality-gated the same way as any selector) but have no dedicated authoring
UI yet.

## 3.4d Optional-interstitial observation (recording-next-steps.md Priority 2, 2026-07-10)

`SkillStep.optional_hint` (`dict | None`) is the recorder's advisory flag that this step's target
sat inside what looked like an optional interstitial (dialog or cookie/consent banner) during
recording — carried verbatim from the recorded event's `optionality`/`branch_hint` fields
(`RecordedEvent`, `packages/conxa-core/conxa_core/models/events.py`; see `docs/TRD.md` §12.1 for
the detection heuristic). The per-step compile loop never reads it. Two consumers convert it into
a real `try_dismiss` branch (§3.4c), both through the same builder
(`compiler/second_opinion.py::build_try_dismiss_from_hint`) so the two paths cannot produce
different branch shapes: the compiler's second opinion at compile time (§3.9), and a human
confirming in Human Edit for any hint the pass left alone. Observed state is still required in
both cases — nothing invents a hint the recorder never produced; what changed on 2026-09-09 is
that the human confirmation can now come *after* the conversion, in Human Review, instead of
before it.

```python
optional_hint: dict | None   # {"kind": "try_dismiss", "container_signal": "<selector>"} or None
```

- **Set by:** `build.py` carries `RecordedEvent.optionality == "stochastic"`'s `branch_hint` onto
  the compiled step unchanged.
- **Surfaced by:** `StepEditorDTO.optional_hint` (same shape), read-only — Human Edit's
  `ReviewQuestionsDialog` asks an "Optional popup?" question when present.
- **Consumed by (compile time):** the second opinion's `suggest_optional` kind (§3.9) — converts
  the step and clears the hint before the package is ever written.
- **Consumed by (review time):** `POST confirm_optional_interstitial` (`skill_id`, `step_index`),
  for a hint the pass left alone — a structural mutation (same shape as `insert_branch_step`,
  bypasses `patch_gate.py`) that rewrites the step's `action` to `try_dismiss`, applies the shared
  builder's `intent`/`branch`/`recovery` (candidates seeded from the step's own recorded selector
  plus the hint's `container_signal`), and clears `optional_hint`.
- Either way the hint is consumed exactly once, and there is no un-confirm command: reversing a
  conversion means editing the step back by hand.

**At replay** an overlay the recording never saw is never closed by the run, a cookie banner included; it
is left for a person (only an ad frame from a known ad network is hidden) (`docs/TRD.md` §11.3). `step_overrides["<idx>"].dismiss` and its
telemetry codes were removed on 2026-12-26.

## 3.4e Multi-Tab Context (TabContext)

`RecordedEvent.tab` (`packages/conxa-core/conxa_core/models/events.py::TabContext`) records which
browser tab produced an event; `SkillStep.tab` (§3.3) is the compiled twin, carried through
verbatim from the event that produced the step. Since 2026-08-23 every tab — including `tab_0` —
compiles to an explicit block, so a return-to-the-initial-tab `tab_switch` marker names its
destination at replay time; only events with no tab stamp (pre-multi-tab recordings) compile to an
empty `tab` field (see `docs/TRD.md` §6.4 for how
the recorder assigns it, §7.1 for compile-time `tab_open`/`tab_switch` marker insertion, §9.1a for
runtime resolution).

```python
class TabContext(BaseModel):
    id: str = "tab_0"
    index: int = 0
    opened_by: Literal["initial", "site", "user"] = "initial"
    opener_tab: str | None = None
    url: str = ""   # editor display only — dropped from the runtime-facing execution.json copy
```

Absent on recordings made before multi-tab support existed — same read-new-fallback-old pattern as
`post_condition` (§3.4d) — so old recordings still validate and old compiled skills replay
identically (every step resolves to the initial page, exactly as before this field existed).

## 3.4f Browser History Navigation (`browser_back` / `browser_forward`, 2026-08-25)

`ActionKind` gained two recorded-only kinds: `browser_back` and `browser_forward`
(`packages/conxa-core/conxa_core/models/events.py`). They capture browser Back/Forward button
presses (and Alt+←/→), which produce no in-page DOM event the bridge could see — the recorder
detects them via per-page CDP navigation-history tracking instead (see `docs/TRD.md` §6.2).

```python
# RecordedEvent.action.value (JSON string):
{"from_url": "https://a.test/detail", "to_url": "https://a.test/list"}
```

- **Recorded by:** `session_pages.py::_drain_nav_history_checks_sync` — synthetic events stamped with
  the tab that fired the navigation.
- **Compiles to:** a real executable `SkillStep` (not a marker): `action=browser_back/
  browser_forward`, `intent=history_back/history_forward`, `url=<to_url>` (informational only),
  `no_recovery_block`, `validation.wait_for={type: url_change, target: <to_url>}`.
- **Replayed as:** `page.goBack()`/`page.goForward()` on the step's resolved tab
  (`runtime/app/handlers.js`) — never rewritten to a URL navigation. Both types are in
  `NAVIGATION_STEP_TYPES`, so the next step waits for page load.
- **Editor:** labels "Browser back"/"Browser forward", category `flow`; not insertable, no
  selector/value fields; url field is not editable.

## 3.4g Manual address-bar navigation (`manual_navigate`, 2026-08-26)

A navigation that is neither Back/Forward nor the natural result of a recorded click/submit (the
user retyped the URL bar or picked a bookmark mid-recording) used to be silently dropped — replay
then had no step for it at all. The recorder now tells the two apart via CDP's
`Page.frameRequestedNavigation` (fires only for page-initiated navigations — link/submit/script,
never address-bar/bookmark/`goto()`; see `docs/TRD.md` §6.2) and emits a `manual_navigate`
synthetic event, same `{from_url, to_url}` value shape as `browser_back`/`browser_forward`.

- **`cause` (2026-09-30; `redirect`/`user` added 2026-11-04).** The value carries `"cause"`: `"action"` (a SPA route change
  or landed within 5 s of a bridge interaction, i.e. an *effect* of that action), `"redirect"` (the site moved on by
  itself after the previous navigation on the page; dropped) or `"user"` (typed address, bookmark; kept). Older
  recordings have no `cause` and fall back to the 5 s timing rule. The compiler
  (`navigation_effects.py`) drops such an event and keeps only its destination as the causing action's
  `post_condition.url_delta` -> an advisory `url_pattern` assertion; it never becomes a `navigate` step.
  **`cause_source` (2026-11-05)** says how the tag was decided: `"browser"` (CDP `Page.navigatedWithinDocument`
  reported `navigationType: "historyApi"`, the page changed its own address) or `"clock"` (a 5 s window:
  fragment changes, navigations right after an interaction, the redirect rule, the residual `user`). Measured on
  real Chromium (2026-11-05 spike): a link click fires `frameRequestedNavigation` with `reason: "anchorClick"`, a
  `pushState` fires `navigatedWithinDocument/historyApi` (and the page's Navigation API reports `userInitiated: false`),
  a server redirect shows as `request.redirected_from` on the final request within ONE navigation, an address-bar
  load fires none of these. The compile ledger entry for a folded navigation (`pass: "navigation_folded"`) carries
  `decided_by`: `"browser"`, `"clock"` or `"legacy_clock"` (no tag at all). When `legacy_clock` no longer appears in
  real compiles, `_LEGACY_WINDOW_S` and the `flag_noise` duplicate-goto branch can go. The spike did not explain Drive's
  *second* committed navigation (`?pli=1` -> `/drive/home`) because a single server redirect is one commit; that needs
  a real Drive recording.
- **Recorded by:** `session_pages.py::_drain_nav_history_checks_sync`, gated on
  `_nav_pending_renderer_initiated` (set by the CDP event, consumed per classification).
- `RecordedEvent.origin: "script" | None` — who caused the event. `"script"` = the browser reported `isTrusted === false` (page code, not the person); `None` = a person, or a recording made before the field existed. `script` events are dropped before any step is built and listed in `compile_report["dropped"]` with `pass: "not_from_user"`. See `docs/TRD.md` event provenance.
- **`compile_report["dropped"]` pass names:** `not_from_user`, `cleanup`, `navigation_folded`, `choice_collapsed`, `date_collapsed`, and `upstream_dedupe` (events `pipeline/run.py` removed: weak hovers, select noise, superseded focus, repeated scrolls; `{pass, sequence, action}`, no value), and `login_page` (events the recorder dropped on a sign-in page, read from `login_drops.json` beside `events.jsonl`: `{pass, action}` only, no `sequence`, no `value`). `choice_collapsed` / `date_collapsed` rows carry `merged_into` (the recorded `sequence` of the step that now does that action). **Accounting (BUILD-23/24):** every input event with a `sequence` is a step's `source_event`, inside a step (an outcome-fork option, a click `repeat_count`), in `archived_steps`, or on this ledger; one that is none of these is listed as `unaccounted` (`compiler/build_prepare.py::_record_unaccounted`). After inputs are reconciled, the compile handler runs the package builder's own rules (`build_prepare.py::record_unbuildable`): each step the build cannot carry is listed as `not_buildable` (`{sequence, pass, action, target?}`), and each input only those steps used goes in `compile_report["dropped_inputs"]: [name]` (absent when none). Both lost passes are named to the person in the `unsupported` question (`clarify.py::lost_sentence`), a safety-floor question that blocks test, approve and publish until answered.
- **`ActionKind` member.** `manual_navigate` must be listed in the `ActionKind` Literal
  (`packages/conxa-core/conxa_core/models/events.py`). `RecordedEvent` is validated **twice** on
  the way to a compiled step — `session_payloads.py::_finalize_payload_sync` and
  `pipeline/run.py::run_pipeline` — and a kind missing from the Literal raises a
  `ValidationError` that is swallowed into `binding_errors`, so the event never reaches
  `events.jsonl` and the step is silently absent from the editor with no user-visible error.
- **Exempt from keyless dedupe.** Like `browser_back`/`browser_forward`, a `manual_navigate`
  carries an empty element target, so `step_anchors.py::clean_steps`' generic
  same-action-same-key rule would match *any* two consecutive ones and collapse them. All three
  kinds are exempted there; without it, an A→B→C address-bar sequence compiles to a single step.
- **Compiles to:** a real `action=navigate` `SkillStep` — the same step type already used for a
  recording's start page and user-opened tabs (`start_and_tabs.py::_navigate_step`). No runtime change
  was required; `navigate` was already fully executable.
- **Not recorded for:** any navigation that follows a page-initiated request (ordinary link
  clicks/form submits) — those are already covered by the click/submit step itself. Verified
  against real pages: an `<a href>` click reports reason `anchorClick` and a form POST reports
  `formSubmissionPost`, so both are correctly excluded.

## 3.4h Native JS dialogs (`dialog_accept` / `dialog_dismiss`, 2026-08-26; record-order + replay-deadlock fix EXEC-29, 2026-09-04)

```python
# RecordedEvent.action.value / SkillStep.value (JSON string):
{"type": "alert" | "confirm" | "prompt", "message": "I am a JS Prompt", "value": "Conxa prompt"}
```

**Recording — two mechanisms.** The primary path (`recorder/dialog_server.py`) overrides
`window.alert/confirm/prompt` themselves via an init script (`DIALOG_OVERRIDE_SCRIPT_TEMPLATE`),
before the page's own scripts ever run — a synchronous XHR to a local per-session
`DialogSyncServer` blocks the page exactly like a real dialog would, and blocks for as long as
the human takes to answer via the Studio's `alwaysOnTop` modal. This replaced an earlier
CDP-based `page.on("dialog", ...)` interception (`session_dialogs.py::_on_dialog` /
`_drain_js_dialog_sync`) that raced a real Chromium-internal patience limit on a slow confirm/
prompt; that path is kept only for `beforeunload`, which cannot be overridden as a callable the
way alert/confirm/prompt can. Either path answers past a 120s timeout with a forced empty
accept so a forgotten dialog never wedges the recording. **Out of scope:** `auth_mode` (the
separate login-capture browser) still auto-accepts immediately — its pump loop never drains a
pending dialog.

- **Compiles to:** a marker `SkillStep` (`action=dialog_accept`/`dialog_dismiss`,
  `no_recovery_block`) whose `value` is the JSON above — `build.py`'s `MARKER_ACTIONS` branch
  keeps it, the same way it keeps `download_observed`'s value. A `prompt`'s typed answer is
  replaced with `{{dialog_answer}}` and the step gets `input_binding="dialog_answer"` so an
  agent replaying the skill can answer differently than the human did while recording;
  `alert`/`confirm` and an empty prompt answer stay literal. A second prompt in the same
  workflow dedupes to `dialog_answer_2` via the existing `_deduplicate_input_bindings`.
- **Record-order fix (EXEC-29):** the dialog server answers from its own request thread, while
  the triggering click's own recorded payload only reaches the recorder once the page's JS
  thread unblocks after the dialog closes — the two can land in the raw event stream in either
  order even though their timestamps are unambiguous. A confirm's answer landing directly next
  to a prompt's answer, with no click between them, used to trip `clean_steps`'s
  duplicate-consecutive-action collapse (built for real double-clicks, which carry a target;
  a marker carries none, so any two adjacent markers compared equal) and silently drop the
  second one — the prompt's typed answer, in the field repro that surfaced this.
  `pipeline/run.py::_reorder_by_timestamp` now stable-sorts every recorded event by its own
  `action.timestamp` before any other processing, and `step_anchors.py::clean_steps` no longer
  applies the duplicate-collapse rule to any `MARKER_ACTIONS` step (dialog markers,
  `download_observed`, tab markers, ...) — both defects share this one fix.
- **Replayed as:** `dialog.accept(interpolate(text, inputs))` / `dialog.dismiss()`
  (`runtime/app/handlers.js::answerDialog`, shared by the marker handlers below and the pre-arm
  described next). `_drainDialogQueue`'s wait is `DIALOG_WAIT_TIMEOUT_MS` (120s,
  `run_config.js`), and `verifyStep` (`assertions.js`) skips post-condition verification
  entirely on a step that left a dialog open.
- **Replay-deadlock fix (EXEC-29):** a native dialog blocks the very Playwright call that opens
  it — `click()`/`fill()`/etc. do not resolve until the dialog is answered, which is Chromium/
  CDP behavior, not something Playwright can be told to skip. Waiting for the *following*
  `dialog_accept`/`dialog_dismiss` step to drain `ctx.dialogQueue` — the only mechanism before
  this fix — therefore deadlocks by construction: that step can never run because the step
  before it never returns. `run.js`'s per-step loop now looks one step ahead before dispatch;
  when the next step is a dialog marker, it arms a one-shot `page.once("dialog", ...)` with that
  marker's answer *before* executing the current step, so Chromium's dialog resolves the
  instant it opens and the triggering action returns normally. The marker step's own
  `_drainDialogQueue` path is unchanged and still handles packs compiled before this fix —
  `answerDialog` tolerates being called twice on the same already-resolved dialog. See
  `docs/TRD.md`'s runtime-timeout section for the accompanying guards (recovery refuses to run
  while a dialog is pending; no unbounded `page.evaluate()` on the resolution hot path).
- **Editor:** unchanged labels ("Accepted dialog"/"Dismissed dialog" →
  `editor/describe.py` also surfaces the recorded message and typed answer in the step list).
- **Not covered:** `beforeunload` confirmations (unhandled on both record and replay) and
  dialogs shown inside the auth-capture browser — see `TODO.md` EXEC-25/EXEC-26.

## 3.4j Outcome fork: `outcome_fork` + `dialog_context`

`SkillStep.outcome_fork` (`dict`) holds the known states of an app after an action and a policy for each; empty for ordinary steps. Mechanism: `docs/TRD.md` §12.4a.

```python
outcome_fork: dict   # {timeout_ms, unknown_policy: "continue"|"stop", clean, states}
# clean:  {observed: bool, observed_in: [session_id]}
# states: [{ id, kind: "dialog", observed_in: [session_id],
#            signature: {title, button_labels, message_tokens, container_selector},
#            options:   [{ id, label, role: "dismiss"|"consequential"|"neutral", recorded: bool, steps: [saved-step dicts],
#                          then?: "end"|"stop" }],     # where the workflow goes AFTER this option; absent = rejoin
#            then_reviewed?: bool,                      # the author answered the "do the next steps still fit?" question
#            policy:    {mode:"auto", option_id, author_approved, reviewed?}
#                     |  {mode:"by_input", input, suggested?, reviewed?}
#                     |  {mode:"ask_human", suggested?, reviewed?}
#                     |  {mode:"continue"}      # leave the popup alone, carry on (a popup the recording never saw)
#                     |  {mode:"stop", message, reviewed?} }]
```

- `policy.author_approved` is written **only** by `set_fork_policy`; the compiler always writes `false`. A consequential option under `auto` without it stops the run (never run, never asked about by default).
- `SkillStep.produces` / `consumes` (both `list[str]`, default empty) are explicit value flow: a `download_observed` step lists the run slots it writes (`downloaded_file_<n>`, plus `downloaded_file` when it is the only download) and an upload bound to one lists the `{{slot}}` names it reads. Filled by `compiler/upload_binding.py::apply_bindings_to_compiled_steps`; no runtime code reads them.
- `Workflow.last_test_outcome` (`dict | None`: `{outcome, title, step_index, step_key, reason, at}`) records a test that ended without a pass or failure (`ended_at_popup`, `ended_before_irreversible`, `stopped`, `previewed`). `last_test_status` is untouched; a pass, a failure or any edit clears it; the lifecycle shows substate `partial` while it is set. A run that ended `couldnt_confirm` or `partly_done` (2026-11-29) is stored the same way, `last_test_status: never` with `last_test_outcome: {outcome, at}` and `last_test_error` kept; its substate is `unconfirmed` (actions `investigate`, `edit`, `test`).
- **Test outcome classes (2026-11-21).** A test ends as a *proven pass* (`last_test_status: passed`), an *unproven pass* or a *couldn't run*. A run that ended `done_please_check` or `submitted` is stored as `last_test_status: never` with `last_test_outcome: {outcome, unproven_steps[], notes[]}` (lifecycle substate `passed_unproven`); `cmd_flow_approve` accepts it only with `checked: true` on the card the outcome came from. A run the runtime flags `_meta["conxa/couldnt_run"]` (today: the test browser was not at its normal size) is not stored at all: `last_test_*` is untouched and the test card shows `outcome: couldnt_run`. A failure to build the test copy before the run shows `outcome: package_build`. The chat digest carries `some_steps_hard_to_find` (from `compile_report.status == "failed"`) and never `compile_status`.
- **Inputs a run needs.** The test card lists `input_mutations.inputs_a_run_needs(doc)`: every declared input some step still mentions plus every `{{name}}` a step uses that was never declared (the package builder applies the same two rules). A card's prefill is `last_test_inputs`, the clarify `recorded` value, the input's `default`, then `source_event.recorded_input_values` (read from the recording; never stored). Recorded `requests.json` sets `extras.sent_mutating_request` on each event at compile; the "app accepted the request" check exists only where it is not `false`.
- **Run record.** `recovery.log` gets one `step_decision` line per step (`{step_index, type, duration_ms, tab, path, outcome, reason}`; `tab` has no query or fragment).
- `policy.reviewed` marks a state the author has answered (so Clarify never asks again). It is also the only thing that lets the runtime pause: `ask_human` / `by_input` without it stop instead, and `execution.json` carries it through (`_saved_fork_step`). Nothing pauses by default; `unknown_policy` `continue` (an older `ask_human` reads the same) leaves an unrecognised surface alone.
- `by_input` declares a `select` input named `policy.input` (options = option labels + `ask`, default `ask`) and sets the fork step's `input_binding`/`value` to it.
- `message_tokens` are value-free words (quoted text and digits stripped); the popup's message never ships. `signature.title` is value-free the same way (`outcome_fork.py::value_free_title`: quoted text in straight or typographic quotes, and digits, removed), and the runtime strips both sides when matching, so packs compiled before this still match.
- `option.then` (EXEC-49 G4) is written only by `set_fork_policy` (`policy.then = {"<option_id>": "rejoin"|"end"|"stop"}`, alone or with a mode). `rejoin` (the default, key absent) carries on with the next recorded step; `end` finishes the run successfully on that path (`runPlan` returns `endedAt`; inside a repeated step it stops instead); `stop` ends the run as "that path is not covered" (non-parkable `forkDecisionNeeded`). A pack that uses `end`/`stop` declares the app-layer capability `fork_then` in `manifest.required_capabilities`.
- The execution form (`execution.json`) is `{type:"outcome_fork", timeout_ms, unknown_policy, clean:{observed}, states:[{id, kind, signature, options:[{id,label,role,steps}], policy}]}` (`skill_package_builder_saved_skill.py::_saved_fork_step`); an option with no runnable steps, or a fork with none, is dropped with a warning. Older runtimes fail loudly on the unknown type — bump `required_runtime` for packs containing one.

`RecordedEvent.surface_context` (optional; EXEC-49 G9): `{items: [{kind: "alert"|"status"|"invalid", words: [str]}]}` (≤3 items, ≤10 words each): what the page SAID after the action (a new `role=alert`/`aria-live`/`role=status` region or an `aria-invalid` field's message) as value-free words, never the text (`bridge.js::buildSurfaceContext`). Observation only: it never becomes a step. The merged understanding row carries it as `said`, and a popup click's row also carries `surface` (the shared class from `outcome_fork.py::classify_surface`).

`RecordedEvent.dialog_context` (optional; absent on older recordings): `{kind: "dom"|"native", container_signal, role, title, message (≤300, compile-time only), has_fields, buttons: [{tag, role, name, text, testid, id, chosen}] (≤8)}`.

`Workflow.variant_session_ids`: `[{session_id, fork_step_key, recorded_at}]` — extra takes of the same task showing a different outcome. Never the workflow's own recording; cleared when the workflow is re-recorded.

Studio RPCs: `set_fork_policy {skill_id, step_index, state_id, policy}`, `apply_variant {workflow_id, session_id, fork_step_key}`, `start_recording {…, variant_of}`, `flow_test_decision {decision: "fork:<choice>"}`.

## 3.4m Agent Span Step (Engine v2 C4; Browser-Use style and absorbing `ai_review`, 2026-11-06)

A planned pause beside §3.4k: no `target`/`identity_bundle`, outside the recovery cascade. TRD §12.7 has the behaviour.
Saved step (editor): `value` = the goal; `agent_span_allowed: ["click","fill","select","scroll","send_keys","navigate",
"go_back","open_tab","switch_tab","close_tab"]` (a subset; `[]` plus an answer schema is a plain question);
`agent_span_until: {"type": "text_present|text_absent|url_pattern|url_changed|state_changed", "target": "…"} | null`
(optional; `target` omitted for the last two); `agent_span_budget: {"actions": 25, "seconds": 600}` (1-100, 10-1800);
`agent_span_on_budget: "fail"`; and the answer fields `agent_span_answer_schema` (a plain-fields JSON schema),
`agent_span_output_name`, `agent_span_on_failure` (`abort|use_default|continue`), `agent_span_default_value`,
`agent_span_attach` (up to 5 input names holding a local file path). Execution step (`execution.json`):

```json
{"type": "agent_span", "goal": "Open the invoice for {{invoice_number}}", "allowed": ["click", "fill", "navigate"],
 "until": {"type": "text_present", "target": "Invoice {{invoice_number}}", "required": true},
 "budget": {"actions": 25, "seconds": 600}, "on_budget": "fail",
 "answer": {"schema": {"type": "object", "required": ["total"], "properties": {"total": {"type": "string"}}},
            "output_name": "invoice", "on_failure": "abort"},
 "attach": ["downloaded_file"]}
```

`until`, `answer` and `attach` are omitted when unset. A question span has `"allowed": []`. `manifest.json` gains
`uses_agent: true` (omitted when false) and `required_capabilities` gains `agent_span` and `agent_span_v2`.
`execute_skill` takes `span_actions: {"<step index>": <one action>}` with `resume_from`, where an action is
`{"kind": "click|fill|select", "candidate_index": n, "value"?}`, `{"kind": "scroll", "value": "up|down"}`,
`{"kind": "send_keys", "value": "Enter"}`, `{"kind": "navigate|open_tab", "url": "https://…"}`, `{"kind": "go_back"}`,
`{"kind": "switch_tab|close_tab", "tab": n}`, `{"kind": "wait", "value": seconds}`, `{"kind": "read_text"}`,
`{"kind": "done", "answer"?: {…}}` or `{"status": "give_up", "why"}`; any action may carry `"user_confirmed": true`
(only after the agent has asked the person). The response carries `_meta["conxa/agent_span"]`: `{step_index, goal,
allowed, budget_left, page_url, candidates (each with in_dialog), context {skill, description, steps_done,
steps_after, inputs}, tabs [{tab, url, title, active}], history, answer_schema, decision_dialog?,
needs_user_confirmation? (the button label)}`. Contract: `models/action_contract.json` (see TRD §8.6).
A free span directly before a step with `destructive: true` is refused at every structural edit
(`agent_span_cannot_directly_precede_a_destructive_step`), at build, and by the runtime before any step runs
(telemetry `step_fail` `fc: "agent_span_before_irreversible"`); only a confirm-only question may sit there (WF-13).
A span's answer names are never declared as `inputs`. The run's text reports an object output as JSON.
A run starts at most 5 free spans (`MAX_AGENT_SPANS_PER_RUN`; confirm-only questions do not count); the next one ends
the run before it starts (telemetry `step_fail` `fc: "agent_span_limit"`, plain message, never parked for recovery).
A Studio test stopped by a person after allowing an irreversible span action returns `after_confirmed: true` on the
`stopped_at_guard` result and the `ended_before_irreversible` card.

## 3.4l App map models (`conxa_core/models/app_graph.py`)

Derived, data-free, Studio-local (cloud sync is a later phase). `Contribution` = what one compiled workflow learned on one host; `AppGraph` = `fold_contributions` over every contribution of that host and workspace. Mechanism and privacy rules: `docs/TRD.md` §12.5.

```
Screen   {id = sha16(host|route), route ("/orders/:id"), title_tokens[<=8], seen (workflows), sources[]}
Action   {id = sha16(from_screen|kind|stable_hash), from_screen, to_screen|null, kind, role,
          name|null (scrubbed label), stable_hash, intent, consequence, input_name|null, seen, sources[]}
Popup    {id, title, button_labels[], message_tokens[], popup_class (decision|dismissable|consent|form),
          container_selector, after_actions[], appeared, absent, options[{label, role, chosen}],
          field_seen, sources[]}
WorkflowPath {skill_id, name, action_ids[]}
Contribution {id = "skill:<skill_id>", app_key, workspace_id, created_at, screens, actions, popups, path}
AppGraph {app_key, workspace_id, schema_version = 1, built_at, screens, actions, popups, paths, contribution_ids}
```

`app_key` is the lowercase hostname without a leading `www.`. A step is filed under the host it **started** on; an action that leaves the host keeps a `to_screen` id that lives in the other host's graph.

`Popup.app_policy` (author's standing answer, only set by `cmd_set_app_popup_policy`): `{"mode": "auto", "option": "<button label>", "author_approved": true}` | `{"mode": "ask_human"}` | `{"mode": "stop", "message"?}` | null. Stored beside the contributions in `policies.json` and applied after every fold.

**`app_knowledge.json`** (per skill, shipped with the code files; optional): `{"schema_version": 1, "apps": {"<host>": {"popups": [{"id", "class", "signature": {"title", "button_labels", "message_tokens", "container_selector"}, "options": [{"label", "role", "chosen"}], "app_policy"}]}}}`, at most 40 popups per host, only for hosts the skill visits. Contains no screens, actions, workflow names or paths. Telemetry: `fork_decided` gains `src: "app_policy"` (state `map:<popup id>`), and `app_obs` reports unplaced popups (see the telemetry table).

**Real-run popup data** (`data/app_graphs/<ws>/<host>/field.json`, Studio only): rows from `GET /api/v1/app-graphs/{app_key}/field` — `{title_tokens[], buttons[], class, count (distinct runs), known, last_seen}`, computed on read from the workspace's own `app_obs` telemetry, ops-tier gated like the drift queue — stored as `[{match_popup_id, popup}]` and applied after every fold: a row matching a covered popup raises its `field_seen`; any other becomes a field-only popup (`sources: ["field"]`, `appeared: 0`).

## 3.4i Iteration: `for_each` (EXEC-38)

`SkillStep.for_each` (`dict`) is the "for each row matching X, do steps A-C" iteration payload —
empty for ordinary steps. Built on the entity-binding machinery (§EntityBinding) already
shipped, not new resolution logic; see `docs/TRD.md` §12.2 for the full mechanism (the
`executeOneStep` extraction that lets a loop body reuse the exact recovery/GATE/VERIFY/dry-run
path every top-level step gets) and its sibling **PROD-3-DRYRUN** section (§10.6a) for the
required dry-run/cap/entity-binding safety mechanisms it depends on.

```python
for_each: dict   # {rows: {container_selector}} XOR {items} XOR {items_rows + columns}, plus as, max_iterations, on_row_error, steps
```

- **`rows.container_selector`** `str` — `[executor]`, a plain CSS selector matching every
  candidate row. Enumerated once, up front, by `runtime/app/resolution.js::enumerateRows` — each
  row's own full trimmed text becomes its identifier. Mutually exclusive with `items` below —
  exactly one row source, never both, never neither, enforced by `_saved_for_each_step` (compiler)
  and `patch_gate.py::_validate_for_each_source` (editor, against the step's effective `for_each`).
- **`items`** `str` — `[contract]`, the name of a runtime input (typically `type: "text"`) whose
  current value drives the loop instead of a DOM scan — e.g. `items: "files"` for a caller-supplied
  comma-separated file list. `runtime/app/resolution.js::splitListInput(raw, cap)` splits on
  commas (or takes an array), trimming/dropping-empty/de-duplicating/capping the same way
  `enumerateRows` does. A body step under this source ordinarily carries no `entity_binding` —
  there is no live row to re-locate.
- **`as`** `str`, default `"row"` — `[contract]`, the name body steps read the current
  iteration's identifier/index under: `{{<as>_id}}` / `{{<as>_index}}`.
- **`max_iterations`** `int` — `[contract]`, **required**. `_saved_for_each_step`
  (`skill_package_builder_saved_skill.py`) drops the step entirely if absent or ≤ 0 — same
  "unfillable step vanishes from execution.json" contract every action uses. Clamped again at
  runtime by `CONXA_MAX_LOOP_ITERATIONS` (default 100).
- **`on_row_error`** `"stop" | "continue"`, default `"stop"` — `[contract]`. `"stop"` propagates a
  row failure as a normal run failure; `"continue"` skips the failing row and proceeds (never
  applies to a cancellation or a hand-over pause inside the body — those always propagate).
  **EXEC-40 (2026-09-13):** a `"continue"` loop that finishes with any row failed, or a loop of
  either mode that finds zero rows/items to process, now pushes a message into the run's own
  `warnings` array (`runtime/app/run.js::runForEachStep`) — previously only tracker-only telemetry
  (`for_each_done`), so a `"continue"` loop could complete and report plain success having silently
  skipped work. Surfaces in the runtime's final result text under the same `"Warning:\n..."` block
  every other advisory issue already uses (`server.js`'s `_allWarnings`).
- **`steps`** — nested body, same shape as `branch.steps`. Each body step's own
  `entity_binding.identifier` is author-set to `{{<as>_id}}`, so `resolution.js::entityRoots`'s
  existing narrowing does all per-row scoping — recovery still cannot substitute a different row.

**Compile.** `entity_binding` detection now runs for every step, not only irreversible ones (a
loop body's ordinary steps need row scoping too) — the confirmation *requirement* stays
irreversible-only, but `handlers/workflows.py::_require_confirmed_entity_bindings` recurses into
`for_each.steps` so a destructive body step's binding can't reach a customer install unconfirmed.

**Editor.** Insertable (`action_registry.py`, category `"iteration"`), scaffolded
(`mutation_common.py::_new_manual_step`), validated (`patch_gate.py::_validate_for_each_patch`
— `steps` rejected on the parent patch, same reasoning as `if_present`'s nested body — plus
`_validate_for_each_source` enforcing exactly one row source), and surfaced read-only via
`StepEditorDTO.for_each_summary`/`.for_each_steps` (same path-addressed projection pattern as
`branch_summary`/`branch_steps`, IDs like `"{skill_id}:{step_index}.for_each.steps[{j}]"`; the
summary carries `items` alongside `container_selector`). **No dedicated nested-body editor UI
yet** — see `TODO.md`.

**Two compile-time input-declaration defects fixed alongside the `items` source (2026-09-13):**
a for_each loop's own `{{<as>_id}}`/`{{<as>_index}}` used to auto-declare as user-facing inputs
the same as any other `{{var}}` a step references — `upload_binding.py::for_each_loop_variable_names`
now excludes them at every auto-declare site
(`input_mutations.py::reconcile_inputs_with_step_values`,
`skill_package_builder_saved_skill.py::_merge_saved_inputs_with_execution_placeholders`), the
same way the `downloaded_file*` family is already excluded. And the BUILD-25 second-opinion pass's
`parameterize_literal` finding could clobber an upload step already auto-bound to
`{{downloaded_file}}`/`{{downloaded_files_dir}}` (`docs/TRD.md`'s "A downloaded file can bind to
a later upload" section) into a hand-typed input instead —
`second_opinion.py::_apply_one` now refuses whenever the step's value already contains any
`{{placeholder}}`, not just when `input_binding` is set. See `docs/TRD.md` §12.2 for the full
account of both.

**One-click "generalize this to a loop" suggestion (EXEC-39, 2026-09-13).**
`compile_report["for_each_suggestions"]` — a new key alongside `second_opinion`/`archived_steps`
— holds `compiler/loop_suggestion.py`'s findings: a fully deterministic (no LLM) proposal to wrap
a single-file download→upload pair into a `for_each` loop, computed after the second-opinion pass
settles. Each entry: `id`, `wrap_start_key`/`wrap_end_key`/`upload_step_key` (step-key addressed,
never index), `template_literal` (the recorded filename), `suggested_input_name`, `as_name`,
`why`, `preview`. Surfaced in `WorkflowResponse.compile_health.for_each_suggestions` (read-time
filtered against a reviewer's prior rejection — see below), so `ForEachSuggestionBanner.tsx` can
show it the moment Human Edit loads. New RPCs (`handlers/copilot.py`):
- **`accept_for_each_suggestion`** `{skill_id, suggestion}` → applies
  `editor/loop_mutations.py::apply_for_each_loop_suggestion` (one atomic document write: the
  step-range splice into a new `for_each`'s body, the literal→`{{<as>_id}}` templating, the
  upload step's rebind to `{{downloaded_files_dir}}`, the new declared input) and returns the
  same `_skill_response` shape every structural mutation RPC does.
- **`reject_for_each_suggestion`** `{skill_id, suggestion}` → logs a rejection via
  `edit_log.py::append_decision` (`field="for_each_suggestion"`, keyed on `upload_step_key`) —
  changes nothing in the document. `workflow_dto.py::_compile_health` reads this log on every
  request and filters out anything already rejected, not just at the next compile — a "Dismiss"
  must not reappear on a plain page reload.

See `docs/TRD.md` §12.2 for the full mechanism, including a `step_key`-ordinal subtlety
(`download_observed`'s fallback key hashes identically across a workflow, disambiguated only by
occurrence position) that made "clear the whole suggestion list on any apply" the correct choice
over "remove just the applied one."

**BUILD-33 (2026-09-13): `redundant_click_key` (optional).** A suggestion entry may additionally
carry `redundant_click_key` — set when the step immediately before `wrap_start_key`'s original
navigate is a hardcoded click on the recorded filename (same tab, its own recorded fingerprint
text containing the filename verbatim), made redundant once the loop navigates straight to each
item's URL. When present, `wrap_start_key` already points at that click (the detector folds it
into the wrap range), and `accept_for_each_suggestion` removes it from `steps` entirely rather
than wrapping it into the loop body, archiving it into `compile_report["archived_steps"]` under
category `superseded_by_loop_navigate` — same archive shape `flag_noise` uses, so it stays
reversible. This ships alongside a structural fix to `archive_flagged_steps` itself: it now
refuses to archive any step that triggers an observed download or opens a file-chooser upload,
independent of what a `flag_noise` finding said — see `docs/TRD.md` §12.2's BUILD-33 writeup.

**BUILD-34 (2026-09-13): `template_literal` matching is percent-encoding-aware.** Every
comparison of `template_literal` against a step's `url` field — the detector's navigate match, the
apply mutation's defensive re-check, and its actual `{{<as>_id}}` templating — goes through
`compiler/loop_suggestion.py::url_contains_literal`/`replace_url_literal`, which decode the URL's
percent-encoding before matching rather than re-encoding the filename (encoding is ambiguous,
decoding isn't). A raw substring check previously missed any filename containing a URL-reserved
character (`+`, space, non-ASCII, ...) entirely, with no error — the suggestion simply never
appeared. See `docs/TRD.md` §12.2's BUILD-34 writeup.

## 3.4n AI Review Step: removed 2026-11-06

Replaced by a question-only agent span (§3.4m). A pack that still holds an `ai_review` step fails loudly at run time ("Unrecognized step type") until it is rebuilt.

## 3.4k Hand-Over Step (EXEC-21, hand-over shape)

The human sibling of the agent span: a planned pause with no `target`/`identity_bundle`, outside the
Tier 1-4 recovery cascade for the same reasons as §3.4m. See `docs/TRD.md` §12.4 for the full
park/resume mechanism (three resume signals — banner, file drop, loopback HTTP — and why the host
lock is released rather than held for the pause); this section is the data shape.

**Execution step** (`execution.json`, emitted by `skill_package_builder_saved_skill.py`'s
`handover` branch):

```python
{
  "type": "handover",
  "message": str,                      # required — dropped at build time if blank
  "on_failure": "abort" | "continue",  # default "abort" — no "use_default": a hand-over produces
                                        # no answer value to fall back to
  "resume_when": dict | omitted,       # an optional probe spec (same shape wait_for_one_of's
                                        # options use) the resumed page must satisfy before the
                                        # next step runs
  "resume_when_timeout_ms": int | omitted,   # default 10000 when resume_when is set
}
```

**Editor-side (pre-compile) fields.** Unlike the span's answer fields, the message shown to the person rides
the step's generic `value` field (the same one the span uses for its goal) —
`VALUE_LABELS["handover"]` labels it "Message shown to the person" — so no dedicated
`handover_message` field exists. Patched only through `patch_gate.py`'s `handover` branch, which
rejects a `recovery` patch outright:

```python
value: str                                   # the message — top-level, not "handover_*"
handover_on_failure: "abort" | "continue"
handover_resume_when: dict | None
handover_resume_when_timeout_ms: int | None  # must be > 0 when present
```

**No new `execute_skill` parameter.** A hand-over produces no structured answer, so unlike
a popup answer's `review_results` there is nothing to pass alongside `resume_from` — and in practice a
resume is normally self-driven (the runtime process itself calls `execute_skill` again the moment
a signal fires, per §10.10), not agent-initiated. A pause response carries `_meta: {"conxa/handover":
{step_index, waiting ("sign_in" | "popup" | "record" | "page" | "step"), message, run_id, resume_http: {port, token, path} | null, resume_file}}` for a
programmatic caller.

**Not built (deliberate, tracked in `TODO.md`):** a compile-time guard rejecting a `handover` step
authored inside a `for_each` loop body — unwinding the loop on the pause throws away the iteration
cursor, so the runtime propagates the pause rather than treating it as a row failure, but nothing
yet stops one from being authored there in the first place; approve/reject and supply-a-judgement,
EXEC-21's other two shapes.

### wait_until, clipboard_write, clipboard_read, call_workflow (2026-10-30)

Four more value-bearing step kinds, authored like `handover` (no selector, no `recovery` block; the generic
`value` carries the main setting, the rest are top-level fields validated by `patch_gate.py`). Each needs an
app layer that lists its capability in `version.json` (`wait_until`, `clipboard`, `call_workflow`); the built
manifest's `required_capabilities` names it, so an older engine refuses the pack instead of misreading the step.

| Kind | Editor fields | Runtime step |
|---|---|---|
| `wait_until` | `value` (selector / text / address fragment / load state), `wait_until_kind` (`element_visible`, `element_hidden`, `text_visible`, `url_contains`, `load_state`), `wait_until_timeout_ms` (1000-120000, default 30000), `wait_until_on_timeout` (`fail` \| `continue`) | `{type, until: {kind, selector\|text\|url\|state}, timeout_ms, on_timeout}` |
| `clipboard_write` | `value` (the text, `{{inputs}}` allowed) | `{type, value}` |
| `clipboard_read` | `value` (the name to keep it under) | `{type, output_name}` — never reported in `outputs` |
| `call_workflow` | `value` (the called workflow's id), `call_workflow_inputs` (`{callee_input: text}`), `call_workflow_outputs` (`{callee_result: caller_name}`) | `{type, call: {skill, version, inputs, outputs}}` — `version` is pinned at build |

A timeout in `wait_until` and every clipboard failure are non-retryable (`badInput`), so they never reach the
recovery cascade. `call_workflow` is checked at build (`conxa_compile/call_workflow_pin.py`: the called
workflow exists, no circle, at most 3 levels deep, no pause inside it, inputs and results match) and again at
run start (`runtime/app/call_workflow.js`).

## 3.4y `validation.effect` — what "done" means for a step (Proof of Done stage 4)

A step that starts work (an upload, a download, a delete, a send, a save, a long job) carries an `effect` beside its
assertions. It is built by `compiler/effects.py` from what the recording really showed and never by the LLM; no check holds
a selector, so there is nothing for chat to re-point.

```
validation.effect = {
  kind:           upload | download | delete | send | save | long_job | choose_files
  required_rung:  performed | accepted | completed | result_exists   # what the runtime requires, capped at what its probes can prove
  target_rung:    ...                                                # what the design wants; a recompile raises required_rung toward it
  identity:       { name: "{{file_name}}" }                          # reserved for stage 5 (the right item, not any item)
  checks: [ { id: "c1", rung, witness: target|renderer|transport|filesystem|fresh_look|later_step,
              role: support|veto, probe: { type, ... }, plain: "...",
              confirmed: bool,   # the author agreed in chat ("How can we tell it worked?")
              calibrated: bool|null,   # a proven test run showed it fires (true) or answered no (false); null = untested
              calibration_basis: [id] } ]   # the checks that proved that run; a mark without it is ignored
  quorum: { witnesses: 1, identity_required: false }   # starts at 1; a passing test raises it to the separate witnesses that answered yes
  time:   { progress_extends, stall_after_s, max_s, long_wait: park|fail }
  on:     { unverified: fail|handover, partial: stop_and_report }
}
```

**`choose_files`** (BUILD-103): a file pick on a page that sends the files only when a later button is pressed. Its one
check is `input_has_files` at rung `accepted` (`required_rung: accepted`), and that press carries `kind: upload` with the
upload checklist. The runtime keys its rules on the kind, not the step type (`proof.js::effectKind`): an `upload` (or, in a
pack without effects, an `upload` step) gets the full completion gate and is never repeated; a `choose_files` step is not
gated and is safe to repeat. Built only when the recorder's request log shows the pick sent nothing and the press sent a
data-changing request: **`requests.json`** beside `events.jsonl`, `{mutating: [{t: epoch ms, method, route?, status?}]}`
for every POST/PUT/PATCH/DELETE a recorded page sent. `route` is kept only for a request to the page's own site: the
path with per-run parts as `:id`, no host, query or body. A recording without these compiles as before. The compiler can
put it on the check as `request_chain.route` ("POST /files/:id"). An assertion may carry `goal: true` (read again at the
end of the run; TRD, P1-H).

Probe types: `input_has_files` (the file box read back after the pick holds exactly the chosen files; "the step ran" is never a
"yes", unreadable is `cant_tell`), `request_chain` (a data-changing request answered 2xx without an error body), `failure_signal`
(a **veto**: its answer "yes" means the failure was seen), `new_text` (value-free words that must appear, taken from the recorder's
`post_watch`), `download_file` run today (`runtime/app/effect_probes.js`); `fresh_look` (upload only: the file's name appears on a fresh load of the same page, more often than before; lifts `required_rung` only after a clean test saw it work) run today; `url_stays` (`{pattern}`: the page now matches it, did not before the action, and still does), `row_with_identity` (`{key: "{{input}}", delta}`: the value is on the page `delta` more times than before), `value_equals` (`{field_step, value}`: a fresh tab re-reads that earlier step's field) and `later_step` (`{step}`: a later step that consumes what this one made ran; or `{row_step, key}`: a later step acted on the row named by `key`, which was not on the page before) run today and are added only by the proof picker's gates (TRD, compile section); none answers `not_yet`. A check a test run showed to be dead
(`calibrated: false`) no longer counts. An older runtime ignores `effect` (it is carried to `execution.json` by
`skill_package_builder_saved_skill.py`), and a pack with no `effect` anywhere behaves exactly as before.

**Recorder `post_watch`** (`RecordedEvent.post_watch`): set only when a progress window or busy indicator was on screen after an
upload or a commit-worded click. `{progress_seen, waited_ms, final_status: [{kind, words}]}`, value-free words only (digits, quotes,
e-mail and addresses dropped). The recorder keeps watching only while progress is visible, up to 15 s, so an ordinary Save is not delayed. `cut_by_stop: true` when
Stop ended the watch while the work was still going: the end was never seen, so `final_status` is empty. It reaches the saved step as an
amendment after the step itself (see TRD "A step is saved the moment the person acts"). **Recorded-step identity (BUILD-80):**
`extras.uid` / `extras.bridge` / `extras.seq` name a step so later amendments find it and the recorder can tell a step was lost;
`recorder_diag.json` carries `capture_gaps: [{kind: lost_step | capture_error | unrecorded_click, ...}]`, value-free; the stop result
carries `capture_gaps` (a count of lost steps).

**Calibration** (`handlers/test_flow.py::_tf_calibrate` → `proof_mutations.calibrate_effects`): only a fully clean pass
(`outcome: done`) calibrates, and only when a check at `completed` or higher answered "yes" in it (otherwise nothing changes). Each mark carries
`calibration_basis` (the ids of the checks that proved the run); a `calibrated`/quorum mark without a basis is ignored by the runtime and by
`has_real_proof`. "cant_tell" and "not_yet" never retire a check, and a `new_text` check (the recording's own words) or a `confirmed` check is
never retired by a run. `new_text` is also the *expected outcome*: when all of a step's `new_text` checks answer "no", only a `result_exists` witness proves the step.
A `request_chain` "yes" counts only requests that are not background traffic (`amb`, see TRD "A witness must be able to say no"). **Publish rule** (`workflows.py::_require_proof_for_irreversible`): in a pack that carries checklists, a step
that cannot be undone needs a support check at `completed` or higher that is `calibrated` or `confirmed`
(`effects.has_real_proof(strict=True)`), otherwise publishing is refused in plain words; the "How can we tell it worked?" question is
then not skippable (`needs_proof`, scoring safety floor). `patch_gate.py` keeps the floor on hand edits.

**App signals** (`AppGraph.signals`, shipped as `app_knowledge.json` → `apps[host].signals`): `{progress, success, failure}`, each a sorted list of at most 24
value-free words (five letters or more, letters of any language) that this app's recordings used for progress, completion and failure. They come from
`Effect.words` (built by `compiler/effects.py::app_words` from `post_watch.progress_words`, the final status and alert/invalid-field words). A word that two groups
share is dropped. The runtime merges them with its English defaults; an app with none is judged by the defaults alone. The dashboard payload gains
`proof_health_by_step` (steps with at least one `couldnt_confirm`/failed verdict: `total`, `proven`, `unproven`, `failed`, `waiting`, `unproven_rate`,
`previous_unproven_rate`).

## 3.4z Run outcome (`execute_skill` result, Proof of Done)

A run no longer ends in just "Done" or an error. Every step is judged on a ladder: `performed` (we did it) <
`accepted` (the app took it) < `completed` (the work finished) < `result_exists` (the right thing is there), from
checks that each answer `yes`, `no`, `not_yet` or `cant_tell`. "Couldn't tell" is its own answer and never counts as
success. The fixed rules live in `runtime/app/proof.js` (`judge`, `nextMove`, `runOutcome`); no AI and no scores.

| Outcome | First words of the result text | Means |
|---|---|---|
| `done` | `Done.` | Every step reached the proof it needed |
| `done_please_check` | `Done, please check.` | Finished, but a low-risk step could not be confirmed (a plain `Please check:` list follows) |
| `submitted` | `Submitted.` | The app accepted the work and it was still running when the call ran out of time. The page is parked (15 min); `structuredContent.resume_from` and `_meta["conxa/proof_wait"]` name the step. Call `execute_skill` again with that `resume_from` to re-check it (nothing is repeated). Not an error |
| `partly_done` | `Partly done.` | Some items of a repeated step were proven and some were not. `structuredContent.items`: `[{step, items: [{item, status: done\|not_confirmed\|failed\|not_started\|skipped}], redo: {input: value}\|null}]`. A success result, or an error result when the loop stopped part way |
| `couldnt_confirm` | `Couldn't confirm.` | A step that cannot be repeated (an upload, a destructive step) ran but could not be confirmed, or nobody was watching (a scheduled run): the run stops. Still an error result |
| failure | anything else | Unchanged |

`structuredContent` is now always present: `{ outcome, steps: [{index, intent, verdict, rung, required, checks: [{rung,
witness, answer}]}] (at most 200), outputs? }`. A caller reads `structuredContent.outcome` first and the first words as
the fallback (an older runtime sends only the words). Older step packs have no `validation.effect` block, so a step needs
`completed` where the completion gate waits for it (an upload, the plan's last acting step), `accepted` where a required
assertion exists, and otherwise only `performed`. Parsers updated together: `server.js::_resultStatus`,
`scheduler_daemon.js::classifyRunResult`, `conxa-execute/app/electron/classify.js`, `handlers/test_run.py::runtime_outcome`
and the CI replay gate (`runtime/test/e2e/gate_replay.js`).

## 3.5 RecoveryBlock

```python
class RecoveryBlock(BaseModel):
    intent: str                # What this step is trying to do
    final_intent: str          # Refined intent for LLM recovery
    anchors: list[dict]        # Visual anchor points for vision recovery
    strategies: list[str]      # ["semantic match", "position match", "visual match"]
    confidence_threshold: float  # 0.85 default
    max_attempts: int          # 2 default
    require_diverse_attempts: bool
```

## 3.6 Assertion

A verifiable post-action condition, checked independently of whether the action itself threw.
Every consequential action (submit click, destructive confirm, text entry/select) compiles with
exactly one **required** (enforced) assertion — the compiler's deterministic "primary signal
picker" in `build.py:_build_assertions` — plus zero or more advisory ones. `required=False`
assertions only log a warning on failure; a `required=True` failure halts the step and descends
into recovery (`runtime/run.js` `verifyStep`).

```python
class Assertion(BaseModel):
    type: str          # "url_changed" | "url_pattern" | "selector_present" | "selector_absent"
                       # | "text_present" | "text_absent" | "value_equals" | "state_changed"
    target: str        # URL prefix, regex pattern, CSS selector, or text string (empty for state_changed)
    expected: str       # value_equals only — expected field value (interpolated against runtime inputs)
    timeout_ms: int    # 5000 default
    required: bool     # True = halt on failure (and descend into recovery); False = warning only
    source: str        # text_present: "result" (words the page showed) | "control" (a button/link label that appeared).
                       # A control's label passes but is never "the result itself": it caps the proof at "accepted"
                       # (runtime assertions.js), since a look-alike control elsewhere satisfies it.
    start_origin: str  # url_pattern only: the site (scheme://host) the pattern names when it is the recording's start
                       # site (compiler/start_origin.py). At run start the runtime swaps it for the site the run starts
                       # on (runtime/app/start_origin.js, BUILD-101 (6)); the same stamp rides on a `url_stays` probe.
```

`EntityBinding` also carries `match` (`"whole"` default | `"contains"`) and `self_target` (bool). `"contains"` is "the
suggestion that shows what was typed" (a list item holds the typed words; `rowsContainingValue`), `self_target` means the
matched row IS the element. The compiler writes it unconfirmed, and it is **inert until `confirmed`**, which only the
`pick_match` answer sets (runtime `isInertBinding`). A `fresh_look` probe on a press that sends files an earlier step
chose carries `file_from` (that pick's step id = its `source_step_key`).

A step inside a popup option, loop or branch body is addressed by one of four path forms (`editor/step_path.py`):
`branch.steps[N]`, `branch.options[J].steps[N]`, `for_each.steps[N]`, `outcome_fork.states[S].options[O].steps[N]`; a
check placed on one is named `<parent step key>::<path>` (`body_address`).

- `url_changed` — the page address must differ from its value before the action. The runtime
  compares against the live pre-action URL; `target` (the recorded before-URL, may be empty) is
  only a fallback when no baseline was captured. To check *where* the page landed, use
  `url_pattern` (regex).
- `selector_present` / `selector_absent` — a selector must (not) be present.
- `text_present` / `text_absent` — visible text must (not) appear.
- `value_equals` — the target field's actual value must match `expected`. Compared normalized
  (trim/collapse-whitespace/lowercase); if the normalized-exact match fails, a "field contains
  expected" fallback is accepted, so masked/formatted fields (phone, currency) still validate.
  Compiled for `fill`/`type`/`select`/`select_option` steps that have a resolvable target
  selector and a recorded value.
- `state_changed` — no `target`; confirms the page shows *some* observable effect (URL,
  interactive-element count, or words that went away) relative to a pre-action baseline captured by
  the runtime. New words alone pass it but prove nothing (`docs/TRD.md`). Synthesized only for commit/destructive clicks
  that have no recorded URL/DOM evidence — the "no silent no-op" guard for evidence-less commits.

**Post-condition preference (recording-next-steps.md Priority 1, 2026-07-10):** before falling
back to the generic wait_for/success_conditions inference above, `_build_assertions` checks the
recorded event's `post_condition` (`RecordedEvent.post_condition`, optional) — a small structured
classification bridge.js computes live against the running page at action time. When
`classified_effect == "dialog_opened"`, its `dialog_signal` claims the enforced slot as a
`selector_present`. When `classified_effect == "value_set"`, a non-redacted `value_readback`
becomes `value_equals`'s `expected` instead of the recorded intent value. This live evidence is
strictly preferred because it's captured against the running page rather than reconstructed
after the fact; the runtime evaluation path is unchanged either way.

## 3.7 ValidationBlock

```python
class ValidationBlock(BaseModel):
    wait_for: dict             # Condition to wait for before asserting
    success_conditions: dict   # Legacy field
    assertions: list[Assertion]
```

## 3.8 WorkflowIntentGraph

Generated by `llm/workflow_intent.py` — one LLM call per workflow, run FIRST in
`compile_skill_package` (before the per-step loop). This single call is the
source of both each step's machine-readable `intent_token` (fed to the compiler's
deterministic logic — recovery policy, destructive gating, validation facets — in
place of the old per-step `intent_generation` calls) and its readable `intent`
prose (becomes `semantic_description`, and the Workflow plan in Human Edit).
Steps the graph leaves tokenless (or every step, if the graph call fails outright)
just compile with a blank/heuristic intent — no per-step LLM fallback call.
Cached per steps-summary+URLs hash under a v2 key namespace (v1 entries predate
`intent_token` and are never reused):

```python
class WorkflowIntentStep(BaseModel):
    index: int                  # position in the cleaned-event sequence
    intent: str = ""            # readable prose ("Enter your email address")
    verification_anchor: str = ""
    intent_token: str = ""      # snake_case machine token (click_sign_in_button)

class WorkflowIntentGraph(BaseModel):
    goal: str                          # "Submit expense report for given period"
    steps: list[WorkflowIntentStep]    # Per-step intent summary
    decision_points: list[dict]        # Points where branching may occur
    expected_end_state: dict           # What success looks like
```

## 3.9 compile_report.second_opinion (BUILD-25)

The compiler's second opinion: `llm/workflow_semantics.py::build_second_opinion` — one
whole-workflow LLM call, run LAST in `compile_skill_package` (after bindings are deduplicated and
`compile_report` itself exists, so the call can route by per-step confidence) — decides, and
`compiler/second_opinion.py::apply_second_opinion` **writes the decisions onto the compiled
steps**. This key is the audit record of what was applied, for the compile log. Nothing in Human
Edit reads it: the changes are simply part of the compiled workflow, indistinguishable from what
the fixed rules produced, and Human Review is the gate for a wrong call. Present only when at
least one finding was applied — absent, not an empty list, when the pass is disabled, fails,
returns nothing, or every finding is rejected. **`second_opinion` absent no longer means
"disabled and failed compiled identically" (2026-09-14):** the compiled steps are still
byte-identical between a disabled pass and a genuinely failed one (this key's own absence, and
every other step field, are unaffected), but a real failure — an exception, or an empty result
paired with a populated LLM `error_detail` — now adds a `second_opinion`/`llm_call_failed` entry
to `compile_report["degraded"]` (§ above) and bumps `status` to at least `"review_needed"`. A
cleanly disabled pass or one that legitimately found nothing leaves `degraded` absent too.

```python
# One entry of compile_report["second_opinion"]:
{
    "step_key": str,   # compiler/step_key.py — identity_bundle.stable_hash + occurrence ordinal,
                        # NEVER step_index (an insert/reorder renumbers every later index —
                        # BUILD-22/BUILD-23)
    "kind": str,        # "rename_binding" | "parameterize_literal" | "suggest_optional" |
                        # "label_phase" | "suggest_assertion" | "flag_noise" (group_steps entries
                        # are listed in compile_report["date_groups"] instead, BUILD-25 f)
    "current": str,     # the existing binding name / literal value / "" for label_phase,
                        # suggest_assertion, flag_noise
    "proposed": str,    # a valid {{placeholder}} identifier (rename_binding/parameterize_literal),
                        # "true"/"false" (suggest_optional), one of login/navigate/act/verify/
                        # cleanup (label_phase), a JSON string {"type": ..., "target": ...}
                        # (suggest_assertion), or one of duplicate_action/no_op_action/
                        # orphaned_hover (flag_noise)
    "why": str,         # human-readable rationale, capped at 280 chars
}
```

What each kind writes, and nothing else:

| kind | fields written on the `SkillStep` |
|---|---|
| `rename_binding` | `input_binding`, plus the matching `{{token}}` inside `value` |
| `parameterize_literal` | `input_binding`, `value` (only on a step with no binding yet — never re-points an existing one) |
| `label_phase` | `phase` (`login`/`navigate`/`act`/`verify`/`cleanup`; §3.4d's sibling field; read by `runtime/app/failure_response.js`'s Tier B recovery prompt, BUILD-25 stage e) |
| `suggest_optional` | `action.action`, `intent`, `branch`, `recovery`, clears `optional_hint` (§3.4d) |
| `suggest_assertion` (stage d) | additively appends one `Assertion` to `validation.assertions` — always `required=False`; restricted to `text_present`/`text_absent`/`url_changed`/`url_pattern`/`state_changed`, never a selector-bearing type. A no-op if an identical `{type, target}` assertion already exists. |
| `flag_noise` (stage d) | removes the step from `steps` (never a field-level write) — only when the recorder itself observed `post_condition.classified_effect == "none"` on a `click`/`hover`/`scroll`/`focus` step with no required assertion and no `input_binding`. See §3.9a. |

`target`, `identity_bundle`, `compiled_selectors` and the frame/tab chain are never touched —
element identity stays fully deterministic (CLAUDE.md Key Invariants). Code (not the model) rebuilds a
step's checks and waits when its effect judgement disagrees with the button's words (2026-11-29).

Two other compile-report keys (2026-11-29), each absent when empty: `date_groups` (applied
`group_steps` findings, `{step_key, kind, current, proposed: {"group": "date_pick",
"last_step_key"}, why}`) and `search_rebinds` (`{step, input}`: clicks rewritten to follow a typed
input, BUILD-22b). When anything is applied or archived the whole `compile_report` is rebuilt from the
mutated/filtered steps, because a `suggest_optional` conversion or a `flag_noise` removal changes
a step's compiled shape (or the step count) after the first report was computed.

## 3.9b Model ledger (Engine v2 C1, 2026-11-06)

`model_ledger.jsonl` (session folder; a chat-level call writes it to `workflows/<id>/`): one JSON line per guarded
model call.

```json
{"ts": "2026-11-06T10:14:02Z", "task": "second_opinion", "prompt_version": "", "attempts": 1, "grade": "",
 "report": {"reference": {"unknown_step_key": {"count": 2, "example": "s_41"}},
            "override": {"unobserved_noise": {"count": 1, "example": "s_09"}}},
 "applied": 3}
```

`compile_report["model_ledger"]` = `{task: {dropped, changed, added, report}}`, written only when something was dropped
(`dropped` = shape + reference counts, `changed` = override + safety, `added` = backfill). The Human Edit DTO exposes
`compile_health.model_ledger` as `{task: {dropped, changed, added}}`, zero rows omitted. Tasks: `second_opinion`,
`clarify_question_copy`, `chat_route_intent`, `chat_change_cards`, `agent_span`. `example` is an id,
never model or page text. Setting `SKILL_MODEL_LEDGER` (`observe` default, `off`).

## 3.9c video_job.json (Engine v2 C2, 2026-11-06)

`sessions/<id>/video_job.json`: `{fingerprint, job_id, state, attempts, first_try, first_try_ts, next_try, last_error,
blocked_code, updated_at}`. `state` is `polling | waiting_cloud | done | blocked | failed`; `polling` and `waiting_cloud`
are live. A record whose `fingerprint` is not the prepared video's is stale and ignored. Schedule after the n-th failed
budget: 60, 120, 300, 600, then 1800 seconds; `failed` after 24 hours.

## 3.9a compile_report.archived_steps (BUILD-25 stage d, 2026-09-10)

`flag_noise` is the second-opinion pass's one destructive kind, and the only one that changes the
*shape* of `steps` rather than a field on one step. `compiler/second_opinion.py::archive_flagged_steps`
removes the matched step from what compiles into the shipped skill, but never discards it — the
full step is saved here so a person can restore one later if the compiler was wrong. `category`
`duplicate_action` also covers a `navigate` step (e.g. a user-opened tab's synthetic navigate
immediately followed by the same navigation the recorder captured) — `navigate` has no
`post_condition_effect` signal, so this one path is gated instead on the step immediately before
it being a navigate to the identical url on the identical tab
(`llm/workflow_semantics.py::_validate_findings`). Present only
when at least one `flag_noise` finding was applied; absent otherwise. Never copied into the shipped
pack (`skill_package_builder_saved_skill.py` only reads from the *returned*, filtered `steps`), and
nothing in the editor consumes it yet — same "written, no reader yet" posture `label_phase` had
before stage (e):

```python
# One entry of compile_report["archived_steps"]:
{
    "step_key": str,    # same identity as second_opinion entries — compiler/step_key.py
    "step": dict,       # the removed SkillStep, in full (model_dump(mode="json"))
    "category": str,    # "duplicate_action" | "no_op_action" | "orphaned_hover"
    "why": str,         # human-readable rationale, capped at 280 chars
}
```

A `parameterize_literal` needs no separate input declaration: `handlers/compile.py` already runs
`reconcile_inputs_with_step_values(doc)` after the package is written, which auto-declares any
`{{var}}` a step references but `inputs` lacks.

Cached per (steps + goal + page_urls + sibling_bindings) hash, sharing the versioned dual-write
cache (`llm/llm_cache.py`) that `workflow_intent.py` also uses. Gated by
`SKILL_LLM_SEMANTIC_SUGGESTIONS_ENABLED` (default on). A disabled, failed, or empty pass falls
back to the rules-only compile — byte-identical to a compile that never ran the pass; a pass that
applies something deliberately is not. See `docs/TRD.md` §7.3 for the validation gates and the
reasoning behind that trade.

## 3.10 Reviewer Edit Log (BUILD-25 stage a, 2026-09-09)

`editor/edit_log.py` appends one line per changed field to `data/skills/{skill_id}/edits.jsonl`
(mirrors `session_events.py`'s `events.jsonl`) for every mutating Human Edit command — hooked once
in `backend.py::Backend.dispatch`, so undo/redo are covered without a per-command call. It is the eval set for
§3.9's pass, scored by `conxa-cloud/scripts/eval_suggestions.py` — which joins on
`(step_key, field)` and now reports `override_rate` (a reviewer editing what the pass wrote)
rather than a precision score — and the training pair for any future fine-tune:

```python
# One line of edits.jsonl:
{
    "ts": str,             # ISO-8601 UTC
    "skill_id": str,
    "command": str,        # the cmd_* RPC name (patch_step, reorder_steps, undo_workflow,
                            #         accept_copilot_proposal, ...)
    "meta_version": int | None,  # document["meta"]["version"] after the mutation; None on a
                            #         decision-only line (append_decision — see below)
    "source": str,         # "human" (default) | "copilot" (BUILD-26 stage d)
    "proposal_id": str | None,  # the copilot proposal's id, when source == "copilot"
    "decision": str,       # "accepted" (append_edit) | "rejected" (append_decision) |
                            #         "fixed" | "still_failing" | "progressed" (append_verification, stage e)
    "step_key": str,       # same key space as compile_report.second_opinion; "overlay:<overlay_id>"
                            #         for a rejected insert_overlay_branch proposal (stage f), which
                            #         has no step_key of its own
    "field": str | None,   # one of: input_binding, value, intent, semantic_description,
                            #         action.action, optional_hint, branch,
                            #         validation.assertions, "_step" (add/remove), or None
                            #         (append_decision / append_verification lines)
    "before": Any,
    "after": Any,
    "why": str | None,     # present on a rejection (the copilot's stated reason) or a verify
                            #         line (the retest's pass/fail message)
    "run_id": str | None,  # present only on a copilot_verify line (stage e) — the retest's run id
}
```

Only this small allow-list of reviewer-editable fields is tracked — never the whole step, which
would carry DOM snapshots and identity bundles into a log meant to stay small. Writing is
failure-silent, matching every other local cache/log in the compile pipeline.

**`source` / `proposal_id` / `decision` (BUILD-26 stage d, 2026-09-10).** An accepted Human Review
Copilot proposal is otherwise indistinguishable from a manual edit in this log —
`backend.py::dispatch()` sets `source="copilot"` when the top-level command is
`accept_copilot_proposal` (which itself delegates to `cmd_patch_step`, so the mutation logic is
unduplicated) and threads the proposal's own id through. A **rejected** proposal changes no
document, so the diff-based `append_edit` hook above writes nothing on its own — `append_decision`
logs it directly into the SAME file (`decision="rejected"`, `before`/`after` both `None`, `why`
carrying the copilot's stated reason) rather than a second file, so the correction dataset never
splits into an accepted-only and a rejected-only half. `eval_suggestions.py` reports the copilot's
own accept rate from these lines (`source == "copilot"`), alongside §3.9's `override_rate`.

**`append_verification` (BUILD-26 stage e, 2026-09-10).** A THIRD writer into the same file — the
verified-retest loop's `decision` is `fixed`/`still_failing`/`progressed` (never `accepted`/
`rejected`), `field`/`before`/`after` are all `None` (this line records an outcome, not a field
diff), and `run_id` names the retest run the verdict was measured against. This is the label that
says whether an accepted proposal actually worked, not just that a reviewer liked it —
`eval_suggestions.py::copilot_verified_fix_rate` reports it separately from `accept_rate`.
