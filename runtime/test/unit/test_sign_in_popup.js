"use strict";
// PG-42 (owner, 2026-12-26): a popup asking to sign in again sends the page to the app's own login page. The person signs in
// there, the run goes back and carries on at the step it stopped at, and nothing that cannot be undone is done twice.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RUNTIME = path.join(__dirname, "..", "..");
const press = (name, over = {}) => ({ type: "click", intent: name, selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, ...over,
  identity_bundle: { signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }], fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });

// A site with a login page and an orders page. `popupOn`: what makes the sign-in popup appear ("open", or a button's name).
async function site(t, { popupOn, stays = false, ordersGone = false, movedTo = "", scripted = false, password = "Your session has expired", tour = false }) {
  const seen = { did: [], visits: [] };
  let signedIn = true, client = "A";
  const server = http.createServer((req, res) => {
    const to = new URL(req.url, "http://x");
    const cookie = /sid=1/.test(req.headers.cookie || "");
    const html = (body) => { res.setHeader("content-type", "text/html"); res.end(`<!doctype html><title>Desk</title>${body}`); };
    const go = (where) => { res.statusCode = 302; res.setHeader("location", where); res.end(); };
    seen.visits.push(to.pathname);
    if (to.pathname === "/did") { seen.did.push(to.searchParams.get("w")); seen.last = `${client} ${to.searchParams.get("at")}`; if (to.searchParams.get("w") === popupOn) signedIn = false; return res.end("ok"); }
    if (to.pathname === "/pick") { client = "B"; return html("<h1>B is chosen</h1>"); }
    if (to.pathname === "/enter") { client = "A"; seen.did.push("signed in"); signedIn = !stays; res.setHeader("set-cookie", "sid=1; Path=/"); return go("/home"); }
    if (to.pathname === "/login") return cookie && signedIn ? go("/home") : html('<h1>Sign in</h1><form action="/enter"><input id="password" type="password"><button id="go">Sign in</button></form>');
    if (to.pathname === "/orders") {
      if (popupOn === "open" && !seen.did.includes("signed in")) signedIn = false;
      if (ordersGone && seen.did.includes("signed in")) return go("/home");
      if (movedTo && seen.did.includes("signed in") && to.search !== movedTo) return scripted ? html(`<button>Send</button><script>setTimeout(() => location.replace("/orders${movedTo}"), 100)</script>`) : go(`/orders${movedTo}`);
      return html(`<input id="note" aria-label="Note"><table id="rows"><tr><td>A</td></tr><tr><td>B</td></tr></table><button>Look</button><button>Approve</button><button>Send</button><div id="p"></div><script>
        const popup = () => { document.getElementById("p").innerHTML = '<div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff"><h2>${password}</h2><input type="password"><button>Later</button><button>Sign in</button></div>'; };
        document.addEventListener("click", async (e) => { const b = e.target.closest("button"); if (!b) return; if (${!seen.did.includes("signed in")} && b.innerText === ${JSON.stringify(popupOn)}) popup(); else if (${tour} && b.innerText === "Look") document.getElementById("p").innerHTML = '<div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff"><h2>New here?</h2><button>Take a tour</button><button>Got it</button></div>'; else document.body.append(b.innerText + " is done"); await fetch("/did?w=" + encodeURIComponent(b.innerText) + "&at=" + encodeURIComponent(location.search)); });
        ${signedIn ? "" : "popup();"}</script>`);
    }
    return html("<h1>Home</h1>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, base: `http://127.0.0.1:${server.address().port}` };
}

async function run(t, opts, steps, args = {}) {
  const { seen, base } = await site(t, opts);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-signin-"));
  const CONXA_DIR = path.join(root, "install"), CONXA_DATA_DIR = path.join(root, "data");
  const ws = path.join(CONXA_DIR, "skill-packs", "ws1");
  const dir = path.join(ws, "_default", "pay", "current");
  fs.mkdirSync(dir, { recursive: true });
  const write = (at, name, what) => fs.writeFileSync(path.join(at, name), JSON.stringify(what));
  write(dir, "manifest.json", { slug: "pay", name: "Pay", version: "1", required_runtime: ">=0.0.0", target_url: base, group_id: "g1", inputs_required: [], checksum: {} });
  write(dir, "execution.json", [...(opts.first || []).map((at) => ({ type: "navigate", url: base + at })), { type: "navigate", url: `${base}/orders${opts.query || ""}` }, ...steps]);
  write(dir, "inputs.json", { inputs: [] });
  write(ws, "pack.json", { workspace_id: "ws1", skills: ["pay"], tracking: { enabled: false },
    groups: [{ id: "g1", name: "Desk group", apps: [{ id: "desk", name: "Desk", login_url: `${opts.otherApp || base}/login`, success_url: `${opts.otherApp || base}/home` }] }] });
  const sessions = path.join(CONXA_DATA_DIR, "cache", "sessions");
  fs.mkdirSync(sessions, { recursive: true });
  write(sessions, "ws1__chat_raw_state.json", { cookies: ["127.0.0.1", "localhost"].map((domain) => ({ name: "sid", value: "1", domain, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" })), origins: [] });
  if (opts.learned) {
    fs.mkdirSync(path.join(CONXA_DATA_DIR, "learned", "ws1"), { recursive: true });
    write(path.join(CONXA_DATA_DIR, "learned", "ws1"), "pay.json", opts.learned);
  }
  const child = spawn(process.execPath, ["--require", path.join(RUNTIME, "test", "fixtures", "person_at_sign_in.js"), "app/server.js"], { cwd: RUNTIME, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CONXA_DIR, CONXA_DATA_DIR, CONXA_SKIP_SELF_UPDATE: "1", CONXA_ACTION_TIMEOUT_MS: "800", CONXA_SECONDARY_ACTION_TIMEOUT_MS: "400",
      CONXA_SIGN_IN_HERE_MAX_WAIT_MS: "20000", CONXA_TEST_PERSON: opts.nobody ? "" : "signs_in", CONXA_TEST_PANEL: opts.panel ? "1" : "", CONXA_TEST_SLOW_SAVE: opts.slowSave || "" } });
  let errors = "";
  child.stderr.on("data", (d) => { errors += d; });
  t.after(async () => {
    const gone = new Promise((r) => child.on("exit", r));
    child.kill();
    await gone;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const pending = new Map();
  let buf = "", id = 0;
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) !== -1; buf = buf.slice(i + 1)) {
      try { const m = JSON.parse(buf.slice(0, i)); if (pending.has(m.id)) pending.get(m.id)(m); } catch (_) { /* not a reply */ }
    }
  });
  const send = (method, params) => new Promise((r) => { pending.set(++id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  const r = await send("tools/call", { name: "execute_skill", arguments: { skill: "pay", workspace_id: "ws1", watch: true, _trigger: "manual", _sign_in_here: true, answer_popups: true, ...args } });
  const waiting = r.result._meta && r.result._meta["conxa/awaiting_auth"];
  const later = waiting && await send("tools/call", { name: "get_execution_status", arguments: { run_id: waiting.run_id, wait_seconds: 40 } });
  return { seen, send, later: later && later.result.content[0].text, text: r.result.content.map((c) => c.text || "").join("\n"), meta: r.result._meta || {}, errors: () => errors.slice(-3000) };
}

const once = press("Send", { destructive: true, validation: { assertions: [{ type: "text_present", target: "Send is done", value: "Send is done", required: true, timeout_ms: 2000 }] } });

test("the person signs in on the login page and the run carries on at its step, pressing it once", async (t) => {
  const r = await run(t, { popupOn: "open" }, [once]);
  assert.match(r.text, /^Done/, r.text + r.errors());
  assert.deepStrictEqual(r.seen.did, ["signed in", "Send"]);
});

test("the stopped page does not open again after the sign-in: the run ends, nothing is pressed elsewhere", async (t) => {
  const r = await run(t, { popupOn: "open", ordersGone: true }, [once]);
  assert.match(r.text, /did not open again after the sign-in/, r.text);
  assert.deepStrictEqual(r.seen.did, ["signed in"]);
});

for (const scripted of [false, true]) test(`another record opens after the sign-in (${scripted ? "by script" : "by the server"}): nothing is pressed on it`, async (t) => {
  const r = await run(t, { popupOn: "open", query: "?id=7", movedTo: "?id=1", scripted }, [once]);
  assert.match(r.text, /did not open again after the sign-in/, r.text);
  assert.deepStrictEqual(r.seen.did, ["signed in"]);
});

test("a choice the site kept for the old sign-in: the run never carries on without it", async (t) => {
  const r = await run(t, { popupOn: "open", first: ["/pick"] }, [once]);
  assert.deepStrictEqual(r.seen.did, [], r.text);
  const again = await run(t, { popupOn: "open", first: ["/pick"], panel: true }, [once]);
  assert.match(again.later, /"state":"(done|completed|success|finished)/, again.later + again.errors());
  assert.deepStrictEqual(again.seen.did, ["signed in", "Send"]);
  assert.match(again.seen.last, /^B /, "started again from the top, so the client is chosen again");
});

test("a popup met after the sign-in is asked about like in any watched run", async (t) => {
  const r = await run(t, { popupOn: "open", tour: true }, [press("Look"), press("Approve")]);
  assert.deepStrictEqual(r.seen.did, ["signed in", "Look"]);
  assert.match(r.text, /needs an answer[^]*New here\?/, r.text);
  assert.match(r.text, /paused/, r.text);
});

test("a run that asks before a step that can't be undone still asks after the sign-in", async (t) => {
  const r = await run(t, { popupOn: "open" }, [press("Look"), once], { _pause_before_irreversible: true });
  assert.deepStrictEqual(r.seen.did, ["signed in", "Look"], r.text);
  assert.ok(r.meta["conxa/guard"], r.text);
});

test("a password to approve a payment is the person's to answer: no sign-in, no login page", async (t) => {
  const r = await run(t, { popupOn: "open", password: "Enter your password to approve this payment" }, [once], { _trigger: "scheduled", _sign_in_here: undefined, answer_popups: undefined });
  assert.deepStrictEqual(r.seen.did, []);
  assert.ok(!r.meta["conxa/session_expired"], r.text);
  assert.match(r.text, /approve this payment/, r.text);
});

test("a popup that is still there after the sign-in ends the run, it does not ask for ever", async (t) => {
  const r = await run(t, { popupOn: "open", stays: true }, [once]);
  assert.doesNotMatch(r.text, /^Done/);
  assert.deepStrictEqual(r.seen.did, ["signed in"]);
});

test("after a step that cannot be undone, a page that cannot be opened again as it was stops the run", async (t) => {
  const r = await run(t, { popupOn: "Approve" }, [press("Approve", { destructive: true }), press("Look")]);
  assert.deepStrictEqual(r.seen.did, ["Approve"], "never signed in to start over, never pressed again");
  assert.match(r.text, /ask the user first/, r.text);
});

test("a press that brought the popup up is never pressed again", async (t) => {
  const r = await run(t, { popupOn: "Send" }, [press("Send", { destructive: true, validation: { assertions: [{ type: "selector_present", target: "#sent", required: true, timeout_ms: 300 }] } })]);
  assert.deepStrictEqual(r.seen.did, ["Send"]);
  assert.match(r.text, /can't be undone and may already have been done/, r.text);
});

test("nobody watches: a scheduled run stops and says a person must sign in", async (t) => {
  const r = await run(t, { popupOn: "open", nobody: true }, [once], { _trigger: "scheduled", _sign_in_here: undefined, answer_popups: undefined });
  assert.deepStrictEqual(r.seen.did, []);
  assert.match(r.text, /nobody to sign in/, r.text);
  assert.ok(r.meta["conxa/session_expired"]);
});

test("no login address is known for the site: the run stops and names the popup, no address is guessed", async (t) => {
  const other = await site(t, {});
  const r = await run(t, { popupOn: "open", otherApp: other.base.replace("127.0.0.1", "localhost") }, [once]);
  assert.deepStrictEqual(r.seen.did, []);
  assert.ok(!r.seen.visits.includes("/login"));
  assert.match(r.text, /Your session has expired/, r.text + r.errors());
  assert.match(r.text, /no sign-in set up/);
});

const note = { type: "fill", value: "hello", selector: 'internal:role=textbox[name="Note"]', validation: { assertions: [] },
  identity_bundle: { signals: [{ engine: "role", selector: 'internal:role=textbox[name="Note"]', durability: 0.9 }], fingerprint: { role: "textbox", tag: "input", aria_label: "Note" }, frame_chain: [], shadow_path: [] } };

test("something typed would be lost: with nothing done that cannot be undone, the run starts again after the sign-in", async (t) => {
  const r = await run(t, { popupOn: "Look", panel: true }, [note, press("Look"), once]);
  assert.match(r.text, /starts again on its own/, r.text + r.errors());
  assert.match(r.later, /"state":"(done|completed|success|finished)/, r.later + r.errors());
  assert.deepStrictEqual(r.seen.did, ["Look", "signed in", "Look", "Send"]);
});

test("a run that did something that cannot be undone is never started over, in the panel too", async (t) => {
  const r = await run(t, { popupOn: "Look", panel: true }, [note, press("Approve", { destructive: true }), press("Look"), once]);
  assert.deepStrictEqual(r.seen.did, ["Approve", "Look"]);
  assert.ok(!r.meta["conxa/awaiting_auth"], r.text);
});

test("steps inside a repeated one count too", async (t) => {
  const r = await run(t, { popupOn: "Look", panel: true }, [{ type: "for_each", rows: { container_selector: "table#rows tr" }, as: "row", max_iterations: 5, steps: [press("Approve", { destructive: true }), press("Look")] }]);
  assert.deepStrictEqual(r.seen.did, ["Approve", "Look"]);
  assert.ok(!r.meta["conxa/awaiting_auth"], r.text);
  assert.match(r.text, /can't be undone and may already have been done/, r.text);
});

test("something done from memory that cannot be undone: the run is never started over after a sign-in", async (t) => {
  const learned = [{ id: "a", version: "1", often: "always", step_key: "gone", signature: null, steps: [press("Approve", { destructive: true })] }];
  const r = await run(t, { popupOn: "Look", panel: true, learned }, [press("Gone", { source_step_key: "gone" }), press("Look"), press("Send")]);
  assert.strictEqual(r.seen.did.filter((w) => w === "Approve").length, 1, JSON.stringify(r.seen.did) + r.text + r.errors());
  assert.ok(!r.seen.did.includes("signed in") && !r.seen.did.includes("Send"), r.text);
});

test("Stop while the new sign-in is being saved: the run never carries on", async (t) => {
  const r = await run(t, { popupOn: "open", slowSave: "3000" }, [once], { _sign_in_here: false });
  const runId = r.meta["conxa/handover"].run_id;
  const until = Date.now() + 30000;
  while (!r.errors().includes("TEST_SAVE_STARTED")) {
    assert.ok(Date.now() < until, r.text + r.errors());
    await new Promise((done) => setTimeout(done, 100));
  }
  await r.send("tools/call", { name: "cancel_execution", arguments: { run_id: runId } });
  await new Promise((done) => setTimeout(done, 10000)); // the save ends: a resume would press Send now
  assert.deepStrictEqual(r.seen.did, ["signed in"], r.errors());
  const status = await r.send("tools/call", { name: "get_execution_status", arguments: { run_id: runId } });
  assert.match(status.result.content[0].text, /"state":"cancelled"/);
});
