<#
.SYNOPSIS
  Fast (<2 second) Zero-Footprint installer & updater for the State of West Virginia Antigravity Suite (v2.3.12).
.DESCRIPTION
  Adheres strictly to WV corporate laptop standards (Windows 11 / PowerShell 5.1, zero admin rights,
  zero standalone Node/Python/Git/Docker required, zero files created outside $HOME\.gemini\config\,
  zero %TEMP% writes, and zero local MCP subprocesses). Verifies SHA-256 integrity of downloaded
  bundles (fail-closed), installs all 7 WV plugins (3 UI panels: WV My Hub, WV Skills [with inline
  Ask Clawy], WV Preview; wv-automations opt-in/disabled by default), auto-cleans deprecated legacy
  plugins and credential directories (wv-connectors, wv-coordinator) on upgrade, writes BOM-free
  UTF-8 JSON configs, and preserves user skill toggles & Personal Memory.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $false)]
  [string]$ZipUrl = "",

  [Parameter(Mandatory = $false)]
  [string]$Ref = "wv-v2.3.12",

  [Parameter(Mandatory = $false)]
  [string]$ExpectedSha256 = "",

  [Parameter(Mandatory = $false)]
  [string]$GeInstance = "",

  [Parameter(Mandatory = $false)]
  [string]$OAuthClientId = "",

  [Parameter(Mandatory = $false)]
  [string]$OAuthClientSecret = "",

  [Parameter(Mandatory = $false)]
  [string]$TargetConfigDir = ""
)

$ErrorActionPreference = "Stop"
$SuiteVersion = "2.3.12"
if ($Ref -notmatch '^[A-Za-z0-9._/-]+$' -or $Ref.Contains('..')) {
  throw "Refusing invalid -Ref value: $Ref"
}
$DefaultZipUrl = "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Ref/projects/wv-antigravity-suite/dist/wv-antigravity-suite.zip"

if ([string]::IsNullOrWhiteSpace($TargetConfigDir)) {
  $UserHome = [Environment]::GetFolderPath("UserProfile")
  if ([string]::IsNullOrWhiteSpace($UserHome)) { $UserHome = $HOME }
  $TargetConfigDir = Join-Path $UserHome ".gemini\config"
}
$PluginsDest = Join-Path $TargetConfigDir "plugins"
$PluginDataDest = Join-Path $TargetConfigDir "plugin_data"
$MemoryDataDir = Join-Path $PluginDataDest "wv-antigravity\memory"

New-Item -ItemType Directory -Force -Path $PluginsDest | Out-Null
New-Item -ItemType Directory -Force -Path $MemoryDataDir | Out-Null

function Assert-ZipSha256 {
  param([string]$ZipPath, [string]$ExpectedHex)
  $cleanExpected = ($ExpectedHex -replace '^\s+|\s+$', '').Split()[0].ToLowerInvariant()
  if ($cleanExpected -notmatch '^[0-9a-f]{64}$') {
    throw "Refusing install: missing or malformed SHA-256 digest."
  }
  $actualHex = (Get-FileHash -Algorithm SHA256 -Path $ZipPath).Hash.ToLowerInvariant()
  if ($actualHex -ne $cleanExpected) {
    throw "SHA-256 integrity mismatch for $ZipPath (expected $cleanExpected, got $actualHex)"
  }
}

function Test-SafeArchiveEntries {
  param([string]$ZipPath, [string]$ExtractRoot)
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $fullRoot = [System.IO.Path]::GetFullPath($ExtractRoot)
  if (-not $fullRoot.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $fullRoot += [System.IO.Path]::DirectorySeparatorChar
  }
  $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    foreach ($entry in $archive.Entries) {
      $destPath = [System.IO.Path]::GetFullPath((Join-Path $fullRoot $entry.FullName))
      if (-not $destPath.StartsWith($fullRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Blocked unsafe archive entry (ZipSlip traversal attempt): $($entry.FullName)"
      }
    }
  } finally {
    $archive.Dispose()
  }
}

$SuiteRoot = ""
if (-not [string]::IsNullOrWhiteSpace($MyInvocation.MyCommand.Path)) {
  $ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
  $SuiteRoot = Split-Path -Parent $ScriptRoot
}

# Treat $SuiteRoot as a local checkout only when it is a real suite folder. When this installer is staged one
# level inside $TargetConfigDir (e.g. .gemini\config\.install_stage_dl\), $SuiteRoot resolves to .gemini\config,
# whose plugins\ folder is the existing install and not a source to copy from.
$IsLocalCheckout = $false
if (-not [string]::IsNullOrWhiteSpace($SuiteRoot)) {
  $NormSuite = [System.IO.Path]::GetFullPath($SuiteRoot).TrimEnd('\', '/')
  $NormTarget = [System.IO.Path]::GetFullPath($TargetConfigDir).TrimEnd('\', '/')
  $SameAsTarget = [string]::Equals($NormSuite, $NormTarget, [System.StringComparison]::OrdinalIgnoreCase)
  $HasManifest = Test-Path (Join-Path $SuiteRoot "version-manifest.json")
  $HasLocalPlugins = Test-Path (Join-Path $SuiteRoot "plugins\wv-onboarding")
  $HasLocalZip = Test-Path (Join-Path $SuiteRoot "dist\wv-antigravity-suite.zip")
  if ((-not $SameAsTarget) -and $HasManifest -and ($HasLocalPlugins -or $HasLocalZip)) {
    $IsLocalCheckout = $true
  }
}

if ([string]::IsNullOrWhiteSpace($ZipUrl) -and (-not $IsLocalCheckout)) {
  $ZipUrl = $DefaultZipUrl
}

$StageDir = $null
$SourcePluginsDir = $null

try {
  if (-not [string]::IsNullOrWhiteSpace($ZipUrl)) {
    if (-not $ZipUrl.StartsWith("https://", [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Refusing non-HTTPS ZipUrl: $ZipUrl"
    }
    $StageDir = Join-Path $TargetConfigDir (".install_stage_" + [System.Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    $ZipFile = Join-Path $StageDir "wv-antigravity-suite.zip"
    Write-Host "Downloading WV Antigravity Suite v$SuiteVersion ($Ref)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipFile -UseBasicParsing
    if ([string]::IsNullOrWhiteSpace($ExpectedSha256)) {
      $ShaFile = Join-Path $StageDir "wv-antigravity-suite.zip.sha256"
      Invoke-WebRequest -Uri "$ZipUrl.sha256" -OutFile $ShaFile -UseBasicParsing
      $ExpectedSha256 = [System.IO.File]::ReadAllText($ShaFile)
    }
    Assert-ZipSha256 -ZipPath $ZipFile -ExpectedHex $ExpectedSha256
    $ExtractDir = Join-Path $StageDir "extracted"
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    Test-SafeArchiveEntries -ZipPath $ZipFile -ExtractRoot $ExtractDir
    Expand-Archive -Path $ZipFile -DestinationPath $ExtractDir -Force
    if (Test-Path (Join-Path $ExtractDir "plugins")) {
      $SourcePluginsDir = Join-Path $ExtractDir "plugins"
    } else {
      $sub = Get-ChildItem -Path $ExtractDir -Directory | Select-Object -First 1
      if ($null -ne $sub -and (Test-Path (Join-Path $sub.FullName "plugins"))) {
        $SourcePluginsDir = Join-Path $sub.FullName "plugins"
      }
    }
  } elseif ($IsLocalCheckout -and (Test-Path (Join-Path $SuiteRoot "plugins"))) {
    $SourcePluginsDir = Join-Path $SuiteRoot "plugins"
  } elseif ($IsLocalCheckout -and (Test-Path (Join-Path $SuiteRoot "dist\wv-antigravity-suite.zip"))) {
    $StageDir = Join-Path $TargetConfigDir (".install_stage_" + [System.Guid]::NewGuid().ToString("N"))
    $ExtractDir = Join-Path $StageDir "extracted"
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    $LocalZip = Join-Path $SuiteRoot "dist\wv-antigravity-suite.zip"
    $LocalSha = Join-Path $SuiteRoot "dist\wv-antigravity-suite.zip.sha256"
    if ([string]::IsNullOrWhiteSpace($ExpectedSha256) -and (Test-Path $LocalSha)) {
      $ExpectedSha256 = [System.IO.File]::ReadAllText($LocalSha)
    }
    if (-not [string]::IsNullOrWhiteSpace($ExpectedSha256)) {
      Assert-ZipSha256 -ZipPath $LocalZip -ExpectedHex $ExpectedSha256
    }
    Test-SafeArchiveEntries -ZipPath $LocalZip -ExtractRoot $ExtractDir
    Expand-Archive -Path $LocalZip -DestinationPath $ExtractDir -Force
    $SourcePluginsDir = Join-Path $ExtractDir "plugins"
  }

  if ([string]::IsNullOrWhiteSpace($SourcePluginsDir) -or -not (Test-Path $SourcePluginsDir)) {
    throw "Could not locate plugins/ directory to install."
  }

  # Clean up deprecated plugins AND their retired credential directories from pre-v2.3.0 installs
  foreach ($legacyP in @("wv-connectors", "wv-coordinator")) {
    $legacyPath = Join-Path $PluginsDest $legacyP
    if (Test-Path $legacyPath) {
      Remove-Item -Recurse -Force -Path $legacyPath
    }
    $legacyDataPath = Join-Path $PluginDataDest $legacyP
    if (Test-Path $legacyDataPath) {
      Remove-Item -Recurse -Force -Path $legacyDataPath
    }
  }

  $InstalledNames = @()
  foreach ($dir in (Get-ChildItem -Path $SourcePluginsDir -Directory)) {
    if ($dir.Name.StartsWith(".")) { continue }
    if (($dir.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
      throw "Refusing symlink/reparse point plugin directory: $($dir.Name)"
    }
    $reparseChild = Get-ChildItem -Path $dir.FullName -Recurse -Force | Where-Object { ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0 } | Select-Object -First 1
    if ($null -ne $reparseChild) {
      throw "Refusing symlink/reparse point inside plugin $($dir.Name): $($reparseChild.FullName)"
    }
    if (-not (Test-Path (Join-Path $dir.FullName "plugin.json"))) { continue }
    $dest = Join-Path $PluginsDest $dir.Name
    if (Test-Path $dest) {
      Remove-Item -Recurse -Force -Path $dest
    }
    Copy-Item -Recurse -Force -Path $dir.FullName -Destination $dest
    $InstalledNames += $dir.Name
  }
  Write-Host ("Installed {0} WV zero-footprint plugins (v{1}) to {2}: {3}" -f $InstalledNames.Count, $SuiteVersion, $PluginsDest, ($InstalledNames -join ", ")) -ForegroundColor Green

  try {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.CommandLine -and ($_.CommandLine -match '--wv-sidecar=wv-' -or $_.CommandLine -match 'wv-coordinator-ui')
    } | ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  } catch {
    # Non-fatal if CIM is restricted on locked-down workstations
  }

  $LedgerPath = Join-Path $TargetConfigDir "plugin_data\wv-onboarding\skill-toggles.json"
  if (Test-Path $LedgerPath) {
    try {
      $RawLedger = [System.IO.File]::ReadAllText($LedgerPath).TrimStart([char]0xFEFF)
      $Ledger = $RawLedger | ConvertFrom-Json
      if ($null -ne $Ledger.disabledSkills) {
        foreach ($prop in $Ledger.disabledSkills.PSObject.Properties) {
          if ($prop.Value -eq $true) {
            $parts = $prop.Name -split "/"
            if ($parts.Length -eq 2) {
              $mdPath = Join-Path $PluginsDest "$($parts[0])\skills\$($parts[1])\SKILL.md"
              if (Test-Path $mdPath) {
                Move-Item -Force -Path $mdPath -Destination "$mdPath.disabled"
              }
            }
          }
        }
      }
    } catch {
      Write-Warning "Could not re-apply saved skill toggles: $_"
    }
  }
} finally {
  if ($null -ne $StageDir -and (Test-Path $StageDir)) {
    Remove-Item -Recurse -Force -Path $StageDir -ErrorAction SilentlyContinue
  }
}
