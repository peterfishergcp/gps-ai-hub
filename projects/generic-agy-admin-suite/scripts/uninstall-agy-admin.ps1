# Zero-residue Windows uninstaller for AGY Admin Center (PF-AGY-ADMIN)
param([switch]$PurgeData)
$ErrorActionPreference = "Stop"
$Target = Join-Path $env:USERPROFILE ".gemini\config\plugins\agy-admin-center"
if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
if ($PurgeData) {
  $DataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\agy-admin"
  if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir }
}
Write-Host "Removed AGY Admin Center. End-user plugins and personal skills were left untouched."
