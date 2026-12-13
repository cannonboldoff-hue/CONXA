// T-BUG-07: seeding saved sign-ins into the on-screen run page never loads (or shows) the sites themselves.
const assert = require("assert");
const { _seedStorageState } = require("../../app/host_browser");

(async () => {
  let routed = null;
  const seen = [];
  const page = {
    route: async (_p, h) => { routed = h; },
    unroute: async () => { routed = null; },
    goto: async (url) => {
      assert.ok(routed, "a site was loaded for real");
      let body = null;
      await routed({ fulfill: async (r) => { body = r.body; } });
      assert.strictEqual(body, "<!doctype html>");
      seen.push(url);
    },
    evaluate: async () => true,
  };
  await _seedStorageState({}, page, { origins: [{ origin: "https://a.test", localStorage: [{ name: "k", value: "v" }] },
                                               { origin: "https://b.test", localStorage: [] }] });
  assert.deepStrictEqual(seen, ["https://a.test"]);
  assert.strictEqual(routed, null);
  console.log("ok seed stand-in");
})().catch((e) => { console.error(e); process.exit(1); });
