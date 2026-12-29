"use strict";
// What a stage tells runStepFrame, and the mark that a step is over.

const DONE = Symbol("done"); // the step is over
const AGAIN = Symbol("again"); // the step starts over from the top

function stepDone(state, step, page) {
  state.hasExecutedStep = true;
  state.prevStepType = step.type;
  state.prevPage = page;
}

module.exports = {
  DONE,
  AGAIN,
  stepDone,
};
