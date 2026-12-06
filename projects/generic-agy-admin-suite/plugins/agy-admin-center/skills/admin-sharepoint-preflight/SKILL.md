---
name: admin-sharepoint-preflight
description: Executes a Day-0 Microsoft SharePoint Online Data Ingestion connector pre-flight for IT Admins - generating a 100% read-only Windows PowerShell diagnostic script (_api/web nested SPWeb subsite check, library BaseTemplate audit, Sites.Selected Read-first Application permission check with Format-List and -ClientId), validating keyless Federated Credentials vs. OAuth, recursivelyCrawlNestedSites immutability, and eeeu_enabled blast radius. Trigger on /admin-sharepoint-preflight, "SharePoint connector preflight", "check nested SharePoint subsites", "audit Sites.Selected permissions", or "debug empty SharePoint search results". Don't use for modifying SharePoint ACLs or tenant permissions without explicit SharePoint Admin approval.
---

# Admin SharePoint Data Ingestion Day-0 Pre-Flight

**Category:** Data Connectors & MCP | **Risk Level:** Read-Only Diagnostic (Zero SharePoint Mutations) | **Origin:** `PF-AGY-ADMIN`

## Step 1: Collect Target SharePoint Parameters
1. `<SHAREPOINT_HOST>` (e.g., `contoso.sharepoint.com`)
2. `<SITE_COLLECTION_PATH>` (e.g., `/sites/policy-hub`)
3. `<TARGET_LIBRARY_PATH>` (e.g., `/sites/policy-hub/sub/KnowledgeLibrary`)
4. `<CONNECTOR_CLIENT_ID>` (Entra App Registration Client ID)

## Step 2: Run the 100% Read-Only 5-Section Windows PowerShell Diagnostic
```powershell
# Prerequisites: Install-Module PnP.PowerShell -Scope CurrentUser
# Newer PnP.PowerShell builds require -ClientId <YOUR_PNP_CLIENT_ID> on Connect-PnPOnline.
$TenantHost = "<SHAREPOINT_HOST>"
$SiteRoot   = "https://$TenantHost<SITE_COLLECTION_PATH>"
$TargetUrl  = "https://$TenantHost<TARGET_LIBRARY_PATH>"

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
    Write-Host "Could not open as folder on root web (if intermediate segment is a nested SPWeb subsite, reconnect directly to that subsite URL): $($_.Exception.Message)" -ForegroundColor Yellow
}
```

## Step 3: Mandatory Pre-Creation Decision Checklist (Stop-and-Confirm)
1. **Nested Subsites (`SPWeb`):** Enable `Recursively Crawl Nested Sites` at connector creation time if any nested subsite exists (immutable after creation).
2. **Least-Privilege `Sites.Selected` Role (Read-First Default):** Use keyless **Federated Credentials** with **`Sites.Selected` Application permission** granted **`Read`** at the target site collection for read-only search/grounding connectors. Only escalate beyond `Read` if an official connector ACL-sync feature explicitly requires it and the SharePoint Admin signs off.
3. **Identity & ACL Alignment (WIF):** Verify lowercase `google.subject` via **debug IdP**, ensure `google.groups` emits Entra `oid` GUIDs, and review `eeeu_enabled` blast radius carefully.
4. Record verified topology in `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
100% read-only diagnostic; zero SharePoint or GCP changes occur during pre-flight.
