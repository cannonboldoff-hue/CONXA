# 18. macOS support (2026-12-03)

Build Studio, the runtime host and the deps bootstrap run on macOS. Windows behaviour is unchanged; every Mac change sits behind a `darwin` check or is a new file, job or route.

- **Host binary name.** A Mac ships `conxa-runtime` (Windows: `conxa-runtime.exe`). `runtime/package.json` builds `build:mac-arm64` and `build:mac-x64`; CI publishes them as release assets `conxa-runtime-darwin-<arch>` and `keytar-darwin-<arch>.node`.
- **Per-chip manifest components.** Mac hosts are published to their own components `conxa_runtime_mac_arm64` / `conxa_runtime_mac_x64`, never to `conxa_runtime` (that would give every Windows runtime a Mac binary on its next self-update). `GET /manifest.json` carries those keys only once published; `manifest_manager.js::hostManifestEntry` reads the one for its own chip. `GET /updates/deps-manifest` adds `conxa-runtime-mac-<arch>` entries; `services/bootstrap.py::_host_deps` takes the matching one (installed as `conxa-runtime`) and ignores the Windows-only ones (`nsis`).
- **Studio packaging.** `electron-builder.yml` has a `mac:` block (dmg for first install, zip for the updater, per chip) and the `conxa-studio://` scheme in `Info.plist`. `GET /updates/studio/latest-mac.yml` proxies the merged update file (`scripts/merge-latest-mac.js` joins the two chips' files); `studio-manifest` returns `mac_url` / `mac_x64_url`.
- **Saved sign-ins.** `saved_session.py` locks them on a Mac with AES-256-GCM under a random key in the user's Keychain (file field `keychain`; Windows keeps DPAPI, field `dpapi`).
- **Start at login.** Scheduled-run autostart is a LaunchAgent (`ai.conxa.runner.<account>`, §13.15).
- **Machine id.** On a Mac `X-Conxa-Machine` hashes the hardware UUID (`IOPlatformUUID`).
- **Signing.** CI signs and notarizes when the `APPLE_*` secrets exist; without them Studio is unsigned and the host binaries are ad-hoc signed.
- **Not checked.** None of this has run on a real Mac (TODO.md, MAC items).
