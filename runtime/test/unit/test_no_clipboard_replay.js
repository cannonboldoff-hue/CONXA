// T-BUG-17: a paste key is never pressed at run time, so the person's clipboard never reaches a website.
const assert = require("assert");
const { HANDLERS } = require("../../app/handlers");

(async () => {
  const pressed = [];
  const page = { keyboard: { press: async (k) => pressed.push(k) } };
  const run = (value) => HANDLERS.keyboard_shortcut(page, { value: JSON.stringify(value) }, {});
  for (const bad of [{ key: "v", modifiers: { ctrl: true } }, { key: "V", modifiers: { meta: true, shift: true } },
                     { key: "Insert", modifiers: { shift: true } }]) {
    await assert.rejects(() => run(bad), /paste is never replayed/);
  }
  assert.deepStrictEqual(pressed, []);
  await run({ key: "s", modifiers: { ctrl: true } });
  assert.deepStrictEqual(pressed, ["Control+S"]);
  console.log("ok no clipboard replay");
})().catch((e) => { console.error(e); process.exit(1); });
