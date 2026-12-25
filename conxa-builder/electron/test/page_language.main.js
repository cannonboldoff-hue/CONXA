"use strict";
// Run by page_language.test.js inside the real Electron: which languages does a local server see from each kind of page?
const { app, BrowserWindow, net } = require("electron");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const panel = require("../browser_panel");

app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "conxa-lang-")));
app.commandLine.appendSwitch("lang", "en-US");
app.whenReady().then(async () => {
  const seen = {};
  const server = http.createServer((req, res) => {
    seen[req.url] = { languages: req.headers["accept-language"], userAgent: req.headers["user-agent"] };
    res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  panel.init(new BrowserWindow({ show: false }), {});
  for (const kind of ["test", "record", "signin"]) {
    const { tabId } = panel.newView(kind, { kind });
    panel.navigate(kind, tabId, { action: "load", url: `${base}/${kind}` });
    while (!seen[`/${kind}`]) await new Promise((r) => setTimeout(r, 20));
  }
  await (await net.fetch(`${base}/own`)).text();
  for (const kind of ["test", "record", "signin"]) await panel.closeRun(kind); // exiting with pages still open crashes Electron
  console.log(`SEEN ${JSON.stringify(seen)}`);
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
