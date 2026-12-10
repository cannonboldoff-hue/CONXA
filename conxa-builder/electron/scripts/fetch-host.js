// Fetches the runtime host (conxa-runtime + keytar.node) that the Studio installer carries inside itself.
// Usage: node scripts/fetch-host.js [win|mac-arm64|mac-x64]   (default: the platform this runs on)
// Writes ../dist/host/<host version>/ ; electron-builder.yml ships ../dist/host as resources/host.
// The host version is the folder name, so the app re-stages its engine exactly when Conxa itself updates.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const API = (process.env.CONXA_CLOUD_API || "https://apis.conxa.in").replace(/\/$/, "");
const target = process.argv[2] || (process.platform === "win32" ? "win" : `mac-${process.arch === "arm64" ? "arm64" : "x64"}`);
const dep = target === "win" ? "conxa-runtime" : `conxa-runtime-${target}`;
const out = path.join(__dirname, "..", "..", "dist", "host");

async function download(url, dest, sha256) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = crypto.createHash("sha256").update(buf).digest("hex");
  if (sha256 && got !== sha256) throw new Error(`${path.basename(dest)}: checksum mismatch`);
  fs.writeFileSync(dest, buf, { mode: 0o755 });
}

(async () => {
  const res = await fetch(`${API}/api/v1/updates/deps-manifest`);
  if (!res.ok) throw new Error(`deps-manifest: HTTP ${res.status}`);
  const spec = ((await res.json()).deps || {})[dep];
  if (!spec || !spec.version || !(spec.files || []).length) throw new Error(`deps-manifest has no "${dep}" build`);
  fs.rmSync(out, { recursive: true, force: true });
  const dir = path.join(out, spec.version);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of spec.files) await download(f.url, path.join(dir, f.filename), f.sha256);
  console.log(`host ${spec.version} (${dep}) -> ${dir}`);
})().catch((e) => { console.error(`fetch-host failed: ${e.message}`); process.exit(1); });
