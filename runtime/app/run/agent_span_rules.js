"use strict";
// Where the AI agent may act in a plan: the per-run limit, confirm-only spans and the
// schedule and irreversible-step refusals.

// The most free agent spans one run may start (TRD 12.7); Studio mirrors it (patch_gate.MAX_AGENT_SPANS_PER_RUN).
const MAX_AGENT_SPANS_PER_RUN = 5;

// The only span allowed right before an irreversible step: a question with no actions whose one valid answer is yes
// and whose no ends the run, so it can gate WHETHER the step runs, never what it acts on (patch_gate.is_confirm_only_span).
function isConfirmOnlySpan(span) {
  const answer = span.answer || {};
  const schema = answer.schema || {};
  const props = schema.properties || {};
  const c = props.confirmed;
  return !(Array.isArray(span.allowed) && span.allowed.length) && Object.keys(props).length === 1 && !!c
    && c.type === "boolean" && Array.isArray(c.enum) && c.enum.length === 1 && c.enum[0] === true
    && Object.keys(c).every((k) => ["type", "enum", "description"].includes(k))
    && Array.isArray(schema.required) && schema.required.length === 1 && schema.required[0] === "confirmed"
    && (answer.on_failure || "abort") === "abort";
}

// Why a workflow with an agent step can't be scheduled, in the words the person reads. A "go ahead?" step is built as
// an agent step too, and must not be blamed on an AI (MD-18). Never the folder name.
function scheduleRefusal(name, steps) {
  const spans = [];
  const list = (x) => (Array.isArray(x) ? x : []);
  const walk = (items) => { // loop bodies, branches and popup options too, as execution_capabilities walks them
    for (const s of list(items)) {
      if (!s) continue;
      if (s.type === "agent_span") spans.push(s);
      walk(s.steps);
      walk(s.body);
      for (const o of [...list(s.options), ...list(s.states).flatMap((st) => list(st && st.options))]) walk(o && o.steps);
    }
  };
  walk(steps);
  const who = name ? `"${name}"` : "This workflow";
  const why = spans.length && spans.every(isConfirmOnlySpan)
    ? "asks for your yes before one of its steps, so someone has to be there when it runs"
    : "has a part that an AI carries out while it runs";
  return `${who} ${why}. It can't be put on a schedule. Run it yourself when you want it done.`;
}

// Index of a free agent span sitting directly before a step marked destructive, or -1.
function spanBeforeIrreversible(steps) {
  for (let i = 0; i + 1 < steps.length; i++) {
    const span = steps[i], next = steps[i + 1];
    if (span && span.type === "agent_span" && !isConfirmOnlySpan(span) && next && next.destructive === true) return i;
  }
  return -1;
}

module.exports = {
  MAX_AGENT_SPANS_PER_RUN,
  isConfirmOnlySpan,
  scheduleRefusal,
  spanBeforeIrreversible,
};
