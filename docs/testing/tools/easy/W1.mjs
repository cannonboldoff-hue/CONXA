// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W1: download the newest ripgrep release file from GitHub. Usage: node W1.mjs <cdpPort> [--runs-only]
import { runCase, download, sha256, sleep, fail } from "./lib.mjs";
import fs from "node:fs";

const ASSET = "x86_64-pc-windows-msvc.zip";

await runCase({
  id: "W1",
  title: "latest release file",
  approvedName: "QA-EZ-F4-W1 latest release file",
  choices: ["The newest version of this file", "The newest one each time"],
  async record(app) {
    await app.address("github.com/BurntSushi/ripgrep/releases/latest");
    const page = app.recPage();
    await page.locator("summary", { hasText: "Assets" }).first().scrollIntoViewIfNeeded(); // the file list loads when seen
    const link = page.locator(`a[href$="${ASSET}"]`).first();
    await link.waitFor({ timeout: 30000 });
    await sleep(2000);
    await app.realClick(link);
    await app.waitText(/Downloaded a file/, 30000);
    await app.waitText(/Clicked .*-pc-windows-msv/, 5000); // the right row, not its neighbour
  },
  async check(_entry, added) {
    const latest = await download("https://github.com/BurntSushi/ripgrep/releases/latest");
    const tag = latest.url.split("/").pop();
    const published = await download(`https://github.com/BurntSushi/ripgrep/releases/download/${tag}/ripgrep-${tag}-${ASSET}.sha256`);
    // The published .sha256 is Windows certutil text; take the 64-hex-digit line.
    const want = published.body.toString().match(/\b[0-9a-f]{64}\b/i)?.[0].toLowerCase() || fail("no hash in the release's .sha256 file");
    const zip = added.find((f) => f.endsWith(".zip")) || fail("the run saved no zip");
    if (sha256(fs.readFileSync(zip)) !== want) fail(`the saved zip is not release ${tag}`);
  },
});
