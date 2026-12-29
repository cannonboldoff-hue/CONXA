"use strict";
// The two shapes a tool answers with.

const text = (t) => ({ content: [{ type: "text", text: t }] });
const err  = (t) => ({ content: [{ type: "text", text: t }], isError: true });

module.exports = { text, err };
