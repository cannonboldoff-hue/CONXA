"use strict";
// Target/frame resolution seam, extracted from run.js: frame-root walking,
// primary identity-bundle resolution, the pre-action GATE, the agent-override
// uniqueness gate, and the frame-scoped DOM inventory used by failure payloads.

const { unique, asObject, asArray } = require("./step_utils");
const { rootCandidates, isFrameNotFound } = require("./resolution/roots");
const { pinOnly } = require("./resolution/pins");
const { entityRoots, isEntityNotFound } = require("./resolution/rows");
const { enumerateRows, splitListInput, readTableRows } = require("./resolution/lists");
const { askedName, landmarkRole } = require("./resolution/names");
const { PRIMARY, maybeScrollForVirtualization, locatorCandidates, resolveStep } = require("./resolution/resolve_step");
const { gateLocator, isFileInputStep } = require("./resolution/gate");
const { validateOverrideSelector } = require("./resolution/override");
const { frameScopedInventory, captureEarlyDomSnapshot } = require("./resolution/inventory");

module.exports = {
  PRIMARY,
  unique,
  asObject,
  asArray,
  rootCandidates,
  isFrameNotFound,
  entityRoots,
  isEntityNotFound,
  enumerateRows,
  splitListInput,
  readTableRows,
  maybeScrollForVirtualization,
  pinOnly,
  locatorCandidates,
  resolveStep,
  askedName,
  landmarkRole,
  gateLocator,
  isFileInputStep,
  validateOverrideSelector,
  frameScopedInventory,
  captureEarlyDomSnapshot,
};
