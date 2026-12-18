# WV Admin Center - Admin Validation & Test Prompts (`v1.7.3`)

All prompts below are **read-only or dry-run first** and pause for explicit confirmation before changing any GCP resource.

1. **Setup & Provisioning (Strict Least-Privilege Dry-Run):**  
   `/admin-project-bootstrap Inspect my active GCP project read-only and print the strict least-privilege dry-run provisioning plan for wvapp-runtime and wv-cloudrun-deployers (do NOT execute any mutations yet).`
2. **Security & Permissions (Read-Only):**  
   `/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on my active project.`
3. **Entra ID WIF Setup (Read-Only Check):**  
   `/admin-wif-entra-setup List existing Workforce Identity Pools in my org and verify 1-provider IAP compliance.`
4. **Model Lifecycle (Read-Only `_AllSpans` SQL):**  
   `/admin-model-lifecycle Generate the Cloud Trace _AllSpans query for my project to find active agents pinned to a model before disabling it.`
5. **SharePoint Day-0 Pre-Flight (Read-Only PowerShell):**  
   `/admin-sharepoint-preflight Generate the read-only 5-section PowerShell script to check nested SPWeb subsites and Read-first Sites.Selected roles.`
6. **Project-Wide Adoption & GE Metrics Snapshot (Requires `roles/viewer` + `roles/serviceusage.serviceUsageConsumer`):**  
   `/admin-adoption-dashboard Collect read-only Adoption, Developer Tools, Usage & Spend, Managed Users, Data Stores, and IAM telemetry as an importable JSON snapshot.`
7. **Incremental Updater (Pinned Tag Dry-Run):**  
   `/wv-admin-update Run with --dry-run --ref wv-admin-v1.7.3 to verify SHA-256 manifest connectivity.`
8. **Server-Side Per-User Spend Caps (Reseller Option, Read-Only Discovery First):**  
   `/admin-user-spend-caps Inspect inference_response logs, warn if jsonPayload.output is present, list existing deny policies, verify roles/iam.denyAdmin, and print dry-run commands from assets/spend-cap/README.md starting in ENFORCEMENT_MODE=monitor.`
9. **Antigravity GA MDM Policy Builder (Read-Only OS Check + Sandbox Pilot):**  
   `/admin-mdm-policy Check read-only whether any OS admin_settings.json exists, then help me validate a safe Antigravity MDM pilot plan with rollback commands for my project.`
10. **Browser-Only Cloud Run + IAP Admin Dashboards (Read-Only Discovery + Dry-Run Plan):**  
   `/admin-deploy-dashboards Run read-only discovery for my project and print the dry-run Cloud Run + IAP deployment plan and rollback commands from assets/admin-dashboards/README.md (do NOT execute mutations until I confirm).`
