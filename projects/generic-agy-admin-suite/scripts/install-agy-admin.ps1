# Opt-in tag-pinned Windows PowerShell 5.1+ installer for Public Sector Antigravity Admin Suite (PF-AGY-ADMIN v1.2.0)
param([string]$Ref = "")
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RepoRef = if ($Ref) { $Ref } elseif ($env:AGY_ADMIN_REF) { $env:AGY_ADMIN_REF } else { "agy-admin-v1.2.0" }
if ($RepoRef -notmatch '^[a-zA-Z0-9._/-]{1,80}$' -or $RepoRef.Contains('..') -or $RepoRef.StartsWith('/')) {
  throw "Invalid release tag/ref: $RepoRef"
}

$ConfigRoot = Join-Path $env:USERPROFILE ".gemini\config"
$Stage = Join-Path $ConfigRoot ".install_stage_agy-admin-center"
$PluginsDir = Join-Path $ConfigRoot "plugins"
$BaseUrl = "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$RepoRef/projects/generic-agy-admin-suite/dist"
$ZipUrl = "$BaseUrl/generic-agy-admin-suite.zip"
$ShaUrl = "$BaseUrl/generic-agy-admin-suite.zip.sha256"

New-Item -ItemType Directory -Force -Path $PluginsDir, $Stage | Out-Null
try {
  $ZipPath = Join-Path $Stage "suite.zip"
  $ShaPath = Join-Path $Stage "suite.zip.sha256"
  Invoke-WebRequest -UseBasicParsing -Uri $ZipUrl -OutFile $ZipPath
  Invoke-WebRequest -UseBasicParsing -Uri $ShaUrl -OutFile $ShaPath
  $Expected = (Get-Content -Raw $ShaPath).Trim().Split()[0].ToLowerInvariant()
  $Actual = (Get-FileHash -Algorithm SHA256 -Path $ZipPath).Hash.ToLowerInvariant()
  if (-not $Expected -or $Expected -ne $Actual) { throw "SHA-256 mismatch: expected $Expected, got $Actual" }
  $Unpacked = Join-Path $Stage "unpacked"
  Expand-Archive -Path $ZipPath -DestinationPath $Unpacked -Force
  $Target = Join-Path $PluginsDir "agy-admin-center"
  if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
  Copy-Item -Recurse -Force (Join-Path $Unpacked "plugins\agy-admin-center") $Target
  Write-Host "Installed AGY Admin Center (PF-AGY-ADMIN ref: $RepoRef) cleanly into $Target."
} finally {
  if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
}
