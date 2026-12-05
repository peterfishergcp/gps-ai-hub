---
name: admin-sharepoint-preflight
description: Executes a Day-0 Microsoft SharePoint Online Data Ingestion connector pre-flight for IT Admins - generating a 100% read-only Windows PowerShell diagnostic script (_api/web nested SPWeb subsite check, library BaseTemplate audit, Sites.Selected Application permission check with Format-List and -ClientId), validating keyless Federated Credentials vs. OAuth, recursivelyCrawlNestedSites immutability, and eeeu_enabled blast radius. Trigger on /admin-sharepoint-preflight, "SharePoint connector preflight", "check nested SharePoint subsites", "audit Sites.Selected permissions", or "debug empty SharePoint search results". Don't use for modifying SharePoint ACLs or tenant permissions without explicit SharePoint Admin approval.
---

# Admin SharePoint Data Ingestion Day-0 Pre-Flight

**Category:** Data Connectors & MCP | **Risk Level:** Read-Only Diagnostic (Zero SharePoint Mutations) | **Origin:** `PF-AGY-ADMIN`

Catches the top 4 root causes of empty SharePoint Data Ingestion results **before** creating the connector: hidden nested subsites (`SPWeb`), Delegated vs. Application `Sites.Selected` permission mistakes, `recursivelyCrawlNestedSites` immutability, and Okta-vs-Entra WIF ACL mismatches.

## Step 1: Collect Target SharePoint Parameters
1. `<SHAREPOINT_HOST>` - Agency SharePoint Online hostname (e.g., `contoso.sharepoint.com`).
2. `<SITE_COLLECTION_PATH>` - Root site path (e.g., `/sites/policy-hub`).
3. `<TARGET_LIBRARY_PATH>` - Full server-relative path to the target library (e.g., `/sites/policy-hub/sub/KnowledgeLibrary`).
4. `<CONNECTOR_CLIENT_ID>` - Microsoft Entra App Registration Application (client) ID for the SharePoint connector.

## Step 2: Run the 100% Read-Only 5-Section Windows PowerShell Diagnostic
Have the SharePoint Admin run this read-only script (~30 seconds) before creating the Gemini Enterprise Data Ingestion connector:

```powershell
# Prerequisites: Install-Module PnP.PowerShell -Scope CurrentUser
# Note: Newer PnP.PowerShell builds require -ClientId <YOUR_PNP_CLIENT_ID> on Connect-PnPOnline.
$TenantHost = "<SHAREPOINT_HOST>"
$SiteRoot   = "https://$TenantHost<SITE_COLLECTION_PATH>"
$TargetUrl  = "https://$TenantHost<TARGET_LIBRARY_PATH>"
$EntraAppId = "<CONNECTOR_CLIENT_ID>"

Connect-PnPOnline -Url $SiteRoot -Interactive

Write-Host "`n=== 1. SUBSITE (SPWeb) vs. FOLDER CHECK ===" -ForegroundColor Cyan
foreach ($u in @($SiteRoot, $TargetUrl)) {
    try {
        $web = Invoke-PnPSPRestMethod -Method Get -Url "$u/_api/web?`$select=Id,Title,Url,ServerRelativeUrl,HasUniqueRoleAssignments"
        Write-Host "[SUBSITE/WEB] $u -> Resolves to: $($web.Url) | UniquePerms: $($web.HasUniqueRoleAssignments)" -ForegroundColor Green
    } catch {
        Write-Host "[NOT A WEB / 404 or 403] $u -> $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

Write-Host "`n=== 2. ALL NESTED SUBSITES UNDER $SiteRoot ===" -ForegroundColor Cyan
Get-PnPSubWeb -Recurse | Select-Object Title, Url, ServerRelativeUrl | Format-Table -AutoSize

Write-Host "`n=== 3. DOCUMENT LIBRARIES & LISTS (BaseTemplate 101/115 = file, 100 = list) ===" -ForegroundColor Cyan
Get-PnPList | Where-Object { -not $_.Hidden } |
    Select-Object Title, BaseTemplate, ItemCount, HasUniqueRoleAssignments, @{N="Path";E={$_.RootFolder.ServerRelativeUrl}} |
    Format-Table -AutoSize

Write-Host "`n=== 4. EXACT Sites.Selected APP PERMISSIONS ON SITE COLLECTION ROOT ===" -ForegroundColor Cyan
Get-PnPAzureADAppSitePermission -Site $SiteRoot | ForEach-Object {
    [PSCustomObject]@{
        PermissionId = $_.Id
        Roles        = ($_.Roles -join ", ")
        Apps         = ($_.Apps | ForEach-Object { "$($_.DisplayName) ($($_.Id))" }) -join "; "
    }
} | Format-List

Write-Host "`n=== 5. INSPECT TARGET FOLDER / UNIQUE PERMS / DRAFTS ===" -ForegroundColor Cyan
$targetRelPath = "<TARGET_LIBRARY_PATH>"
try {
    $folder = Get-PnPFolder -Url $targetRelPath -Includes ListItemAllFields.HasUniqueRoleAssignments, ItemCount, Files, Folders
    Write-Host "Folder found: $targetRelPath | Direct ItemCount: $($folder.ItemCount) | UniquePerms: $($folder.ListItemAllFields.HasUniqueRoleAssignments)"
    $folder.Files | Select-Object Name, MajorVersion, MinorVersion, Level, CheckOutType, Length | Format-Table -AutoSize
} catch {
    Write-Host "Could not open as folder on root web (if an intermediate segment is a nested SPWeb subsite, re-run Connect-PnPOnline directly against that subsite URL): $($_.Exception.Message)" -ForegroundColor Yellow
}
```

## Step 3: Mandatory Pre-Creation Decision Checklist (Stop-and-Confirm Before Creating Connector)
1. **Nested Subsites (`SPWeb`):** If Section 1 or Section 2 reveals ANY nested subsite above `<TARGET_LIBRARY_PATH>`, you **MUST enable `Recursively Crawl Nested Sites`** at connector creation time (this setting is immutable after creation).
2. **Keyless Federated Credentials (Recommended):** Use **Federated Credentials** (not OAuth 2.0 Refresh Token) with Microsoft Graph / SharePoint **`Sites.Selected` Application permission** (not Delegated) + `FullControl` granted at the site collection root so ACL sync works without password/secret rotation or personal Site Collection Admin traps.
3. **Identity & ACL Alignment (WIF):**
   - Verify `google.subject=assertion.email.lowerAscii()` (or `assertion.upn.lowerAscii()`) using the WIF console **debug IdP** button.
   - If the library uses Entra Security / M365 groups, ensure WIF emits Entra group `oid` GUIDs via `google.groups`.
   - If enabling **`eeeu_enabled: true`** (*Everyone Except External Users*), verify no external/contractor accounts reside in the Workforce Identity Pool and remember it applies **connector-wide** and requires a **full sync** afterward.
4. Record the verified site topology and connector settings in `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
Because this pre-flight is 100% read-only, zero SharePoint or GCP changes occur during diagnosis. If a new connector is later created alongside an older one, validate item count and user ACL search results before deleting the legacy connector.
