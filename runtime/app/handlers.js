"use strict";
// Action dispatch seam, extracted from run.js: the HANDLERS table, branch
// primitives (best-effort by invariant — never enter the recovery cascade),
// executeStep, recovery embedding, and agent-override injection.

require("./handlers/navigation");
require("./handlers/typing");
require("./handlers/pointer");
require("./handlers/extract");
require("./handlers/choices");
require("./handlers/date_pick");
require("./handlers/checks");
require("./handlers/files");
require("./handlers/branches");
require("./handlers/clipboard");
require("./handlers/dialogs");

const { HANDLERS } = require("./handlers/table");
const { readOnlyTitle, noteShortRead } = require("./handlers/run_notes");
const { clickWithWitness } = require("./handlers/click");
const { readExtractRows, readExtractValue } = require("./handlers/extract");
const { _ensureChoiceMenuOpen, liveOptionIndex, _resolveChoiceOption } = require("./handlers/choice");
const { _dateValueMatches } = require("./handlers/date_pick");
const { openedInTab } = require("./handlers/files");
const { probePresent, resolvableBranchStep, runBranchBody } = require("./handlers/branches");
const { restoreClipboard } = require("./handlers/clipboard");
const { answerDialog, recordedDialogType, promptAnswer } = require("./handlers/dialogs");
const { PRE_DISPATCH_STEP_TYPES, executeStep } = require("./handlers/execute_step");
const { NOOP_STEP_TYPES, enrichStepsWithRecovery, applyStepOverrides } = require("./handlers/plan_steps");

module.exports = {
  restoreClipboard,
  openedInTab,
  readExtractRows,
  NOOP_STEP_TYPES,
  PRE_DISPATCH_STEP_TYPES,
  probePresent,
  resolvableBranchStep,
  runBranchBody,
  HANDLERS,
  executeStep,
  clickWithWitness,
  enrichStepsWithRecovery,
  applyStepOverrides,
  answerDialog,
  recordedDialogType,
  promptAnswer,
  _dateValueMatches,
  _ensureChoiceMenuOpen, liveOptionIndex, _resolveChoiceOption,
  readExtractValue,
  readOnlyTitle,
  noteShortRead,
};
