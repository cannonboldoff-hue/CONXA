"use strict";
// run.js — the stable public barrel for the run engine; run-plan ORCHESTRATION is in run/.
//
// The engine was decomposed along its natural seams (behavior-preserving); the
// one-way dependency direction is:
//   run_plan (run/plan.js, run/step.js and the rest of run/)
//     → cascade.js        (Tier 1/2 recovery ladder + remedies)
//     → handlers.js       (action dispatch table, branch primitives, executeStep)
//     → assertions.js     (post-condition VERIFY family)
//     → locators.js       (withLocator modes, selector derivation, action helpers)
//     → resolution.js     (frame roots, identity-bundle resolution, GATE, override gate)
//       → interpolate.js · step_utils.js · run_config.js · recovery_log.js
//         uploads.js · retry_budget.js (leaves)
//
// Everything below remains exported from here unchanged — server/ and the
// test suite import through this barrel.

const { mapErrorToCode } = require("./tracker");
const { appendRecoveryEvent } = require("./recovery/recovery_log");
const { interpolate } = require("./interpolate");
const { checkRetryBudget: _checkRetryBudget, clearRetryBudget } = require("./recovery/retry_budget");
const { rootCandidates, frameScopedInventory, gateLocator, validateOverrideSelector } = require("./resolution");
const {
  stepAssertions,
  capturePreStepSignature,
  verifyStep,
  hasRequiredAssertion,
  needsStateChangedBaseline,
} = require("./proof/assertions");
const {
  NOOP_STEP_TYPES,
  probePresent,
  executeStep,
  enrichStepsWithRecovery,
  applyStepOverrides,
} = require("./handlers");
const { recoverWithSelector, a11yRecoveryName, layer1Ladder, recoverStep } = require("./recovery/cascade");
const { resolveUploadPaths, extractZipOnce, uniqueDownloadName } = require("./page/uploads");
const { stepFailure } = require("./run/failures");
const {
  uploadFileName,
  runIfDecision,
  declaredOutputNames,
  collectOutputs,
  flattenAnswer,
  markPick,
  takePickNote,
} = require("./run/step_info");
const { MAX_AGENT_SPANS_PER_RUN, scheduleRefusal, spanBeforeIrreversible } = require("./run/agent_span_rules");
const { isAuthFailure, sameAddress, addressHoldsTheStep } = require("./run/sign_in");
const { NAVIGATION_STEP_TYPES, waitForPageToAnswer, parkAndRecheck } = require("./run/page_watch");
const { detectFault } = require("./run/faults");
const { requestOnlyWeak, resolveLaterProofs } = require("./run/prove");
const { noteTypedBox, typedRecheckKeys, checkTypedBoxes } = require("./run/typed_boxes");
const { dismissNativeQuestions } = require("./run/native_box");
const { mayAskPerson, askWhichOption, askWhichElement, elementChangedMessage } = require("./run/ask_person");
const { missingStepSkipped } = require("./run/skip_missing");
const { askAboutBlockingPopup } = require("./run/popups");
const { runPlan } = require("./run/plan");
const { sweepOldRuns } = require("./run/old_runs");
const { countSurface } = require("./run/popup_controls");

// checkRetryBudget is exported for server/execute/admit.js's budget enforcement; kept under its
// own name to make the "budget is checked there, not here" split explicit.
const checkRetryBudget = _checkRetryBudget;

module.exports = {
  addressHoldsTheStep,
  sameAddress,
  requestOnlyWeak, // exported for tests only
  waitForPageToAnswer,
  spanBeforeIrreversible,
  scheduleRefusal,
  markPick,
  mayAskPerson,
  askWhichOption,
  askWhichElement,
  missingStepSkipped,
  takePickNote,
  elementChangedMessage,
  uploadFileName,
  MAX_AGENT_SPANS_PER_RUN,
  NOOP_STEP_TYPES,
  NAVIGATION_STEP_TYPES,
  resolveLaterProofs,
  appendRecoveryEvent,
  interpolate,
  resolveUploadPaths,
  extractZipOnce,
  enrichStepsWithRecovery,
  applyStepOverrides,
  executeStep,
  uniqueDownloadName,
  sweepOldRuns,
  runPlan,
  stepFailure,
  detectFault,
  countSurface,
  askAboutBlockingPopup,
  dismissNativeQuestions,
  noteTypedBox,
  checkTypedBoxes,
  typedRecheckKeys,
  parkAndRecheck,
  runIfDecision,
  collectOutputs,
  declaredOutputNames,
  flattenAnswer,
  checkRetryBudget,
  clearRetryBudget,
  mapErrorToCode,
  isAuthFailure,
  verifyStep,
  gateLocator,
  a11yRecoveryName,
  capturePreStepSignature,
  hasRequiredAssertion,
  needsStateChangedBaseline,
  recoverWithSelector,
  recoverStep,
  layer1Ladder,
  probePresent,
  validateOverrideSelector,
  stepAssertions,
  rootCandidates,
  frameScopedInventory,
};
