# QA fix plan (run of 2026-12-04)

From three read-only planning passes. Paths: CF = conxa-cloud/backend/app/api, FE = conxa-cloud/frontend/src, B = conxa-builder, C = B/python/conxa_compile, R = runtime/app.

## Owner decisions (2026-12-05)
- BUG-034: test and run require only the apps the workflow visited; recording requires the start app.
- BUG-014: warn and make the person confirm a capture found by position; a recorded number must read back as a number.
- BUG-028: a suggestion in a list that appeared right after typing may be picked when it contains the typed text, exactly one match (amend CLAUDE.md and TRD).
- BUG-005: cancel keeps the paid plan until period end, then free.
- BUG-033: every org admin gets every permission in every group (their roster entry; a desktop token still is never admin), plus "nobody can run" warning.
- BUG-022: keep the chat request as the task, flag the missing read-back, person re-records.
- BUG-011/030: keep ids, better display labels from the saved understanding; drop an earlier value overwritten on the same field; ask about a click with no effect.
- BUG-003/001: say "builds" everywhere customer-facing; website buttons start checkout; hide "Pay yearly" until yearly plan ids exist. Cashfree stays TEST for QA.
- BUG-021: if the person says the odd test value was deliberate, restore the earlier passing status; the failed run stays in history.
- Also: "Last checked 3 h ago" plus re-check on page open; a run-proven sign-out stays red until new sign-in; hide typed-answer box before build; never-recorded host after a failed step = signed out; label with extra badge fails closed; similar values ask, never auto-merge; raw ids under Details, audit filter lists all actions; cross-group sign-in sharing after pilot.

## Work order and fixes
1. BUG-032/037: put the group entry in each skill manifest.json (C/skill_package_builder_output.py ~304); R/sync.js adds it to pack.groups (newest wins) before pack.json is written; plain error at R/browser.js:1672 (update test/e2e/integration_execute_failure_cleanup.js:103). Tests: runtime/test/unit/test_sync.js, conxa-cloud/tests/test_skill_package_builder.py. TRD 5.3.1.
2. BUG-014: R/page_scripts.js extractDescriptor returns tag; R/resolver.js contradicts() true on tag mismatch; C/recorder/bridge.js label rules 4,5 only if _isCaptionedControl; labelIsExplicit only label[for]/enclosing/aria-labelledby (BUG-030). Plus decision (warn/confirm position capture, numeric shape). Tests test_resolver.js, test_recorder_bridge_js.py, test_element_descriptor_agreement.py.
3. BUG-008/024: R/handlers.js aria_listbox select_option: match live options of the listbox by group_label with matchOption, click nth option; 0 or >1 fails. test_choice_menu_open.js. Check value_equals .first() at R/assertions.js:401.
4. BUG-028: C/compiler/selector_filters.py:316 also clean "semantic","anchors"; contains-match rule for fresh suggestion lists. test_personal_text_scrub.py.
5. BUG-029: R/run.js isAuthFailure: host (minus www.) not among plan's recorded hosts, after a failed step. test_auth_recovery.js.
6. BUG-026: C/compiler/effects.py calibrate_effect: required_rung first, quorum counts only checks at/above it. test_effects.py. Confirm rebuild resets calibration.
7. BUG-025/015/034: R/server.js _meta["conxa/session_expired"].apps (ids+names; mid-run from browser.js captureReAuth); B/python/handlers/test_flow.py:858-883 marks only those; card names app, raw detail under Technical details; required apps = visited (visited_hosts/apps_for_workflow); group_store.py:354 probe "ready" cannot clear a run-set expiry unless session file changed. Verify Jira marker theory: sandbox/data/cache/sessions/_auth_expired.json.
8. BUG-021: pass failure_kind to input_check_question (clarify.py:379-399, test_flow.py:818); restore status on "deliberate".
9. BUG-020: build.py:1821-1841 reuse binding when whitespace-normalised value equals. BUG-031: video/merge.py:173-189 date_cell; timeline_understanding.extract_candidates skips. BUG-022: carry task from harness.py:671-685 through draft, card, cmd_create_workflow. BUG-011/030: per decision.
10. Studio UI: BUG-023 App.tsx:333 <ChatPage key="thread"/>; BUG-013 PublishPage.tsx:71 fill suggested version, show why disabled; BUG-012 main.js:587-591 asset root from account home; BUG-027 manifest name = workflow name, Execute App.tsx:278 refresh list on focus; BUG-002 plan label map in usageApi.ts, neutral seat bar; BUG-009 harness.py:493 wider filter, applied to hint and model reply, instruction at test_flow.py:1059; BUG-007 GroupAuthWizard.tsx:546; BUG-016 Conversation.tsx:189 pin only open, no count in recap, hide typed box before build, no raw ids; BUG-006 splash text; BUG-010 cover panel while signing in (needs timeline evidence).
11. Cloud: BUG-001 CF/cashfree_routes.py:353,560 access.email_for fallback, plain errors in BillingPage.tsx, yearly keys in render.yaml, hide yearly; BUG-005 POST /subscriptions/cancel + button; BUG-033; BUG-035 PeoplePage.tsx:61 reset roles; BUG-036 actor in product_routes.py:119, group_access_change audit; BUG-017 providers.tsx; BUG-018 SkillPackagesPage.tsx:21,98, /me email, ids under Details; BUG-003 wording; BUG-019 add CONXA_GITHUB_DISPATCH_TOKEN to render.yaml (owner sets secrets); BUG-004 check trial_started_at, likely not a bug.

## Needs the owner
Render/GitHub secrets for BUG-019; Cashfree test plans and keys, Clerk email claim; trial_started_at check for BUG-004; saved site sign-ins for live retests.
