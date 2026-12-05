# Zero-residue Windows uninstaller for WV Admin Center (PF-WV-ADMIN)
param([switch]$PurgeData)
$ErrorActionPreference = "Stop"
$Target = Join-Path $env:USERPROFILE ".gemini\config\plugins\wv-admin-center"
if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
if ($PurgeData) {
  $DataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\wv-admin"
  if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir }
}
Write-Host "Removed WV Admin Center. End-user plugins and personal skills were left untouched."
