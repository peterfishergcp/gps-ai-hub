---
name: admin-mdm-policy
description: Guides IT Admins and evaluators through designing, validating, piloting, and rolling out Antigravity Desktop GA MDM Pre-Login & Central Configuration (admin_settings.json) across macOS Jamf, Windows Intune/GPO, and Linux workstations - enforcing fail-closed schema validation, consumer Gmail login blocks, Workforce Identity Federation (WIF) provider pinning, Metadata-only logging preservation rules, and mandatory post-demo rollback commands. Trigger on /admin-mdm-policy, "configure admin_settings.json", "lock down Antigravity login", "demo Antigravity MDM safely", "block personal Gmail in Antigravity", or "pin WIF provider in Antigravity". Don't use for Layer 3 agency-config.json onboarding (use /admin-project-bootstrap).
---

# Antigravity GA MDM Pre-Login & Central Configuration (`/admin-mdm-policy`)

**Category:** Configurations & Governance | **Risk Level:** Read-Only Discovery / OS Policy Writes Require Explicit Human Confirmation | **Origin:** `PF-WV-ADMIN`

Use this playbook to configure Antigravity Desktop's OS-enforced **`admin_settings.json`** policy cleanly via **macOS Jamf Pro**, **Windows Intune / GPO**, or **Linux**, or to run a safe, reversible 2-minute pilot in **your sandbox or evaluation GCP project (`<YOUR_PROJECT_ID>`)**.

> **Fail-Closed Warning:** Antigravity Desktop fails closed if `admin_settings.json` contains malformed JSON, unknown fields, or schema violations (such as missing `dependentRequired` fields). Always validate JSON in **WV Admin Center -> MDM Policy** or via `plutil -lint` / `jq` / `ConvertFrom-Json` before touching any OS MDM folder, and never leave a test policy behind on a daily laptop.

---

## Policy Precedence & Metadata Logging Preservation

| Policy Layer | Applies To | Authority / Precedence | Metadata Logging (`inference_response`) |
| :--- | :--- | :--- | :--- |
| **Pre-Login Controls** (`authControls`, `proxy`, `caCertPath`) | **All deployments** (Gemini Enterprise, PayGo, Gateway, Air-Gapped) | Enforced by Antigravity Desktop **before login completes** (blocks consumer Gmail, pins WIF provider, pins project/location/license, sets proxy/CA). | Preserved 100% when `licenseType: "enterprise"` and custom `gateway` is **OFF**. |
| **Cloud Console -> AI developer tools** | Signed-in **Gemini Enterprise** subscriptions | **Authoritative** for signed-in Gemini Enterprise users; local runtime governance blocks below are ignored when signed in to Gemini Enterprise. | Active Metadata-only logging (no prompts, code or responses; includes each user's email) for **WV Admin Center -> Tokenomics** and `/admin-user-spend-caps`. |
| **Local Runtime Governance** (`agentControls`, `featureControls`, `browserControls`, `mcpControls`, `pluginControls`) | **PayGo**, **Enterprise Gateway**, and **Air-Gapped** deployments | Enforced locally by `admin_settings.json`. Recommended WV Admin Center posture: `pluginControls: { "pluginsDisabled": false, "marketplaceDisabled": true }`. | `licenseType: "paygo"` or enabling custom `gateway` **bypasses** Gemini Enterprise `businessaicode.googleapis.com/inference_response` Metadata-only logging. |

> **Critical Path Distinction:** Antigravity Desktop reads `admin_settings.json` from `/Library/Application Support/Antigravity/admin_settings.json` (macOS) and `C:\ProgramData\Antigravity\admin_settings.json` (Windows), which is separate from Layer 3 Antigravity Templates under `Google/Antigravity`. Both files use `/etc/antigravity/` on Linux.

---

## Step 1: Read-Only Discovery (Check Existing OS Policy First)
Run strictly read-only checks for the target OS before proposing any write (never modify files or print credentials):

**macOS:**
```bash
ls -la "/Library/Application Support/Antigravity/admin_settings.json" 2>/dev/null || echo "NO_OS_ADMIN_SETTINGS"
test -f "/Library/Application Support/Antigravity/admin_settings.json" && plutil -lint "/Library/Application Support/Antigravity/admin_settings.json"
```

**Windows PowerShell:**
```powershell
$p = Join-Path $env:ProgramData 'Antigravity\admin_settings.json'
if (Test-Path -LiteralPath $p) { Get-Item -LiteralPath $p | Select-Object FullName, Length, LastWriteTime } else { "NO_OS_ADMIN_SETTINGS" }
```

**Linux:**
```bash
ls -la /etc/antigravity/admin_settings.json 2>/dev/null || echo "NO_OS_ADMIN_SETTINGS"
test -f /etc/antigravity/admin_settings.json && jq -e 'type == "object"' /etc/antigravity/admin_settings.json >/dev/null && echo "JSON_VALID"
```

If an existing OS-managed `admin_settings.json` is already present, report it to the operator immediately and do not overwrite an MDM-managed file without change-control approval.

---

## Step 2: Explicit Parameter Confirmation & Schema Validation
Confirm these parameters explicitly with the admin before generating a dry-run plan:
- **`<YOUR_PROJECT_ID>`:** sandbox, evaluation, or production GCP project ID (`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)
- **`gcpLocation`:** `"global"`, `"us"`, or `"eu"`
- **`licenseType`:** `"enterprise"` *(recommended - preserves Metadata-only logging 100%)* or `"paygo"` *(warn: bypasses BAIC `inference_response` Metadata-only logging)*
- **Strict `dependentRequired` check:** If `gcpProjectId` **or** `gcpLocation` is set, **all three** of `gcpProjectId`, `gcpLocation`, and `licenseType` **must** be set together.
- **`disableConsumerLogin`:** `true` (recommended) to block personal Gmail accounts pre-login.
- **Optional `wifProvider`:** Must match `^(//iam\.googleapis\.com/)?locations/[^/]+/workforcePools/[^/]+/providers/[^/]+$` (e.g., `locations/global/workforcePools/<YOUR_WIF_POOL_ID>/providers/<YOUR_PROVIDER_ID>`).
- **Optional pre-login network/TLS:** `caCertPath` (absolute PEM bundle path) and `proxy.address` (`https://...` without embedded credentials).
- **Optional PayGo / Gateway / Air-Gapped runtime governance blocks:** `agentControls` (`permissionPreset`, `remotePermissionPreset`: `request_review` | `auto` | `turbo`), `featureControls` (`remoteControlEnabled`, `remoteAgentsEnabled`, `multiagentControls`), `browserControls` (`browserEnabled`, `javascriptExecutionPolicy`: `disabled` | `request_review` | `not_enforced`, `actuationAllowedUrls`), `mcpControls` (`mcpEnabled`), `pluginControls` (`pluginsDisabled: false`, `marketplaceDisabled: true`), and optional `gateway` (OFF by default; warn loudly about Metadata-only logging bypass if enabled).

Point the admin to **WV Admin Center -> MDM Policy** for interactive validation, live JSON preview, and 1-click export, or use the bundled starter template `assets/admin_settings.enterprise.example.json`.

---

## How to Demo Safely in a Sandbox / Evaluation Project (2-Minute Walkthrough)
Use this safe, reversible sequence in **your sandbox or evaluation GCP project (`<YOUR_PROJECT_ID>`)**:

1. **Export the Enterprise-Safe Minimal Payload (preserves Metadata-only logging 100%):**
   Save this validated file as `./admin_settings.json` (leave custom `gateway` OFF and keep `licenseType: "enterprise"`):
   ```json
   {
     "authControls": {
       "disableConsumerLogin": true,
       "gcpProjectId": "your-sandbox-project-id",
       "gcpLocation": "global",
       "licenseType": "enterprise"
     }
   }
   ```
2. **Stage the file read-only on your evaluation workstation** using the exact dry-run OS command in Step 3 (only after explicit confirmation).
3. **Prove Consumer Gmail Rejection Pre-Login:**
   Relaunch Antigravity Desktop and attempt sign-in with a personal `@gmail.com` account. Antigravity blocks the consumer account before login completes.
4. **Sign In with a Business Evaluation Account & Verify Metadata Logging:**
   Sign in with your organization or sandbox test account assigned a license in `<YOUR_PROJECT_ID>`, send one short test prompt, and verify `businessaicode.googleapis.com/inference_response` Metadata-only logs (no prompts, code or responses; includes each user's email) continue arriving in **WV Admin Center -> Tokenomics** (or read-only via `gcloud logging read 'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"' --limit=3 --project="<YOUR_PROJECT_ID>" --format="json(timestamp,labels.user_id,jsonPayload.metadata.totalTokenCount)"`).
5. **Optional Fail-Closed Verification (Evaluation Profile Only):**
   On a disposable test profile or dedicated sandbox VM (never on a shared production machine), verify that an invalid JSON payload fails closed cleanly instead of silently ignoring MDM policy, then restore valid JSON.
6. **Mandatory Post-Demo Cleanup (Never Leave a Daily Laptop Locked):**
   Immediately run the OS rollback command below and relaunch Antigravity Desktop to confirm normal sign-in is restored:
   - **macOS:** `sudo rm -f "/Library/Application Support/Antigravity/admin_settings.json"`
   - **Windows PowerShell (Admin):** `Remove-Item -LiteralPath "$env:ProgramData\Antigravity\admin_settings.json" -Force`
   - **Linux:** `sudo rm -f /etc/antigravity/admin_settings.json`

---

## Step 3: Hardened OS Dry-Run Deployment & Rollback Plan (Stop-and-Confirm)
Always print the exact dry-run deploy AND rollback commands for the target OS and **STOP for explicit human confirmation** before executing any mutating command. Never write directly to OS MDM directories without approval.

### macOS (Jamf Pro) — `/Library/Application Support/Antigravity/admin_settings.json`
```bash
# Dry-run lint & symlink check first
plutil -lint ./admin_settings.json
test ! -L "/Library/Application Support/Antigravity" && test ! -L "/Library/Application Support/Antigravity/admin_settings.json"

# Hardened root-owned 0644 install (after explicit confirmation)
sudo install -d -m 0755 -o root -g wheel "/Library/Application Support/Antigravity"
sudo install -m 0644 -o root -g wheel ./admin_settings.json "/Library/Application Support/Antigravity/admin_settings.json"

# Rollback
sudo rm -f "/Library/Application Support/Antigravity/admin_settings.json"
```

### Windows (Intune 64-bit SYSTEM / GPO) — `C:\ProgramData\Antigravity\admin_settings.json`
```powershell
# Dry-run JSON parse check first
$src = ".\admin_settings.json"
$null = (Get-Content -LiteralPath $src -Raw -Encoding UTF8) | ConvertFrom-Json

# Hardened install + NTFS read-only ACL for Users (after explicit confirmation)
$dir = Join-Path $env:ProgramData "Antigravity"
$dst = Join-Path $dir "admin_settings.json"
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Copy-Item -LiteralPath $src -Destination $dst -Force
$acl = Get-Acl -LiteralPath $dst
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("NT AUTHORITY\SYSTEM", "FullControl", "Allow"))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("BUILTIN\Administrators", "FullControl", "Allow"))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("BUILTIN\Users", "ReadAndExecute", "Allow"))
Set-Acl -LiteralPath $dst -AclObject $acl

# Rollback
Remove-Item -LiteralPath "$env:ProgramData\Antigravity\admin_settings.json" -Force -ErrorAction SilentlyContinue
```

### Linux — `/etc/antigravity/admin_settings.json`
```bash
# Dry-run JSON check & hardened root-owned install (after explicit confirmation)
jq -e 'type == "object"' ./admin_settings.json >/dev/null
sudo install -d -m 0755 -o root -g root /etc/antigravity
sudo install -m 0644 -o root -g root ./admin_settings.json /etc/antigravity/admin_settings.json

# Rollback
sudo rm -f /etc/antigravity/admin_settings.json
```

See `assets/README.md` for Jamf Pro, Microsoft Intune, Windows GPO, and Linux packaging guidance alongside WV Admin Center's Layer 3 `agency_layer3_config.json`.

---

## Step 4: Local Change-Control Ledger
After any approved deployment or rollback completes, append a concise entry (UTC timestamp, active `gcloud` / OS operator account, `<YOUR_PROJECT_ID>`, `/admin-mdm-policy`, target OS / sandbox, `licenseType` & Metadata-only logging status, summary of changes, and rollback command) to `~/.gemini/antigravity/plugin_data/wv-admin/audit/admin_audit_log.md`.
