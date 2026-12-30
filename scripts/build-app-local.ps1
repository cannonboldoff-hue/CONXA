<#
.SYNOPSIS
  Build the real (obfuscated) runtime app layer locally and drop it exactly
  where a real download would — so Test Skill uses the identical code path as
  Production. Dev only — never touches Production.

.DESCRIPTION
  Runs the SAME pipeline as build-runtime-app.yml: file list + obfuscation
  profiles come from runtime/app-layer-files.json (the single source of truth
  both pipelines consume — they cannot drift), the check_app_layer_files.js
  guard runs first, and javascript-obfuscator gets identical flags per profile.
  version.json has the same shape (app_version, min_host, built_at, per-file
  sha256). The only differences: it writes straight into
  <CONXA_STUDIO_HOME>\deps\conxa-app\<version>\ instead of publishing a GitHub
  Release, and min_host is "0.0.0" so any host exe will load it.

  This is the SAME folder conxa_compile/conxa_runtime.py's _bootstrap_app_dir()
  scans in Production (after a real download) — Test Skill's ensure_test_sandbox()
  copies whatever's here into the sandbox and creates the `current` junction
  itself (stage_runtime_payload(), same code either way); this script does NOT
  create a `current` junction here, matching the flat shape a downloaded app
  layer has before staging.

  Any other version already under deps\conxa-app\ is deleted first, so there's
  always exactly one — deterministic, and avoids competing with a real download
  that might land there too (e.g. from clicking "Build Installer").

  Run this after editing server.js, run.js, resolver.js, recovery.js, or any
  other app-layer file listed in runtime/app-layer-files.json. For bootstrap.js
  or anything else bundled into the exe itself, use build-runtime-local.ps1
  instead — bootstrap.js runs only from inside conxa-runtime.exe; nothing on
  disk ever loads a conxa-app/ copy of it.

.EXAMPLE
  .\scripts\build-app-local.ps1
#>
param()

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $Root "runtime"

$StudioHome = if ($env:CONXA_STUDIO_HOME) { $env:CONXA_STUDIO_HOME } else { "$HOME\.conxa-dev" }
$DepsRoot = Join-Path $StudioHome "deps\conxa-app"

# Same guard CI runs before building: manifest coverage + require closure.
Write-Host "-- guard: app-layer-files.json ------------------------------------"
Push-Location $RuntimeDir
try { node check_app_layer_files.js; if ($LASTEXITCODE -ne 0) { throw "app-layer-files.json guard failed" } }
finally { Pop-Location }

# One build at a time: an exclusive handle on a lock file, released by Windows when this process ends (even on a
# crash). Two overlapping builds used to leave the sandbox copy incomplete ("no usable app layer").
New-Item -ItemType Directory -Force -Path $DepsRoot | Out-Null
$lockPath = Join-Path (Split-Path -Parent $DepsRoot) ".conxa-app-build.lock"
try { $buildLock = [System.IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
catch { throw "Another build-app-local.ps1 is running for $StudioHome. Wait for it to finish." }

$stamp = Get-Date -Format "yyyyMMddHHmmss"
$appVersion = "app-v0.0.0-local.$stamp"
$versionDest = Join-Path $DepsRoot $appVersion
# Built next to deps\conxa-app, never inside it, then renamed in whole: Studio's sandbox staging scans
# deps\conxa-app and must never see a half-written version.
$buildDir = Join-Path (Split-Path -Parent $DepsRoot) ".conxa-app-building.$stamp"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

# Each folder of parts goes back into its entry file first (runtime/pack_app_layer.js): protection costs start-up time per file.
$packedDir = "$buildDir.packed"
Push-Location $RuntimeDir
try { node pack_app_layer.js $packedDir; if ($LASTEXITCODE -ne 0) { throw "pack_app_layer.js failed" } }
finally { Pop-Location }
$manifest = Get-Content (Join-Path $packedDir "app-layer-files.json") -Raw | ConvertFrom-Json

Write-Host "-- obfuscating app layer -------------------------------------------"
$hashes = @{}
foreach ($entry in $manifest.files) {
  $f = $entry.name
  $src = Join-Path $packedDir "app\$f"
  $out = Join-Path $buildDir $f
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
  # Flag sets mirror build-runtime-app.yml's "Obfuscate app JS files" step exactly;
  # per-profile rationale lives in app-layer-files.json's $comment.
  $obArgs = @($src, "--output", $out,
    "--compact", "true",
    "--identifier-names-generator", "mangled",
    "--string-array-rotate", "true",
    "--string-array-shuffle", "true",
    "--dead-code-injection", "false",
    "--debug-protection", "false")
  switch ($entry.profile) {
    "no-self-defending" {
      $obArgs += @("--self-defending", "false",
        "--string-array", "true",
        "--string-array-encoding", "rc4",
        "--string-array-threshold", "0.75")
    }
    "in-page" {
      $obArgs += @("--self-defending", "false",
        "--string-array", "false")
    }
    default {
      $obArgs += @("--self-defending", "true",
        "--string-array", "true",
        "--string-array-encoding", "rc4",
        "--string-array-threshold", "0.75")
    }
  }
  Push-Location $RuntimeDir
  try { npx --yes javascript-obfuscator @obArgs } finally { Pop-Location }
  $hashes[$f] = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
}
foreach ($f in $manifest.assets) { # not JavaScript: shipped as it is
  Copy-Item -LiteralPath (Join-Path $packedDir "app\$f") -Destination (Join-Path $buildDir $f)
  $hashes[$f] = (Get-FileHash (Join-Path $buildDir $f) -Algorithm SHA256).Hash.ToLower()
}

$versionJson = @{
  app_version = $appVersion
  min_host    = "0.0.0"
  built_at    = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  # One source of truth: runtime/app/version.json (a copied list here once dropped loop_rows). Same in build-runtime-app.yml.
  capabilities = @((Get-Content (Join-Path $RuntimeDir "app\version.json") -Raw | ConvertFrom-Json).capabilities)
  files       = $hashes
} | ConvertTo-Json -Depth 5
# No-BOM write: Windows PowerShell 5.1's `Out-File -Encoding utf8` prepends a BOM, which makes
# bootstrap.js's JSON.parse of version.json fail (silently — "no usable app layer").
[System.IO.File]::WriteAllText((Join-Path $buildDir "version.json"), $versionJson, (New-Object System.Text.UTF8Encoding($false)))

Remove-Item -LiteralPath $packedDir -Recurse -Force
Move-Item -LiteralPath $buildDir -Destination $versionDest
# Only one version needed locally — drop any other (a stale local build, or a
# real download from Build Installer) so resolution is unambiguous. After the move, so there is never none.
Get-ChildItem $DepsRoot -Directory | Where-Object { $_.Name -ne $appVersion } |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force }
$buildLock.Dispose()

Write-Host "-----------------------------------------------------------------"
Write-Host "App layer rebuilt: $versionDest ($($hashes.Count) files)"
if (-not (Test-Path (Join-Path $StudioHome "deps\conxa-runtime"))) {
  Write-Host ""
  Write-Host "No host exe staged yet — also run .\scripts\build-runtime-local.ps1"
  Write-Host "before Test Skill will work."
}
Write-Host ""
Write-Host 'Next Test Skill run will re-stage the sandbox with this build (see ensure_test_sandbox() in conxa_compile/conxa_runtime.py).'
Write-Host "-----------------------------------------------------------------"
