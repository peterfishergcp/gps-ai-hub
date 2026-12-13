# Antigravity Desktop GA MDM Packaging Reference (`admin_settings.json`)

This directory accompanies `/admin-mdm-policy` and **WV Admin Center -> MDM Policy**.

## Target OS File Paths
- **macOS (Jamf Pro):** `/Library/Application Support/Antigravity/admin_settings.json` (root-owned `0644`, never symlinked)
- **Windows (Intune 64-bit SYSTEM / GPO):** `C:\ProgramData\Antigravity\admin_settings.json` (SYSTEM + Administrators FullControl, Users ReadAndExecute)
- **Linux:** `/etc/antigravity/admin_settings.json` (root-owned `0644`)

## Policy Rules
1. **Fail-Closed JSON:** Antigravity Desktop fails closed if `admin_settings.json` is invalid JSON, contains unknown keys, or violates `dependentRequired` (`gcpProjectId`, `gcpLocation`, and `licenseType` must be set together whenever `gcpProjectId` or `gcpLocation` is specified).
2. **Metadata-Only Logging Preservation:** Keep `authControls.licenseType = "enterprise"` and custom `gateway` **OFF** so Gemini Enterprise `businessaicode.googleapis.com/inference_response` Metadata-only logging (no prompts, code or responses; includes each user's email) stays active for **WV Admin Center -> Tokenomics** and `/admin-user-spend-caps`.
3. **Cloud Console Precedence:** For signed-in Gemini Enterprise users, **Cloud Console -> AI developer tools** policy governs runtime features and ignores local runtime blocks (`agentControls`, `featureControls`, `browserControls`, `mcpControls`, `pluginControls`). Pre-login `authControls`, `proxy`, and `caCertPath` still apply everywhere.

## Starter Payload
See [`admin_settings.enterprise.example.json`](admin_settings.enterprise.example.json) for the minimal Enterprise-safe starter template, or use **WV Admin Center -> MDM Policy** for interactive schema validation and OS deploy/rollback commands.
