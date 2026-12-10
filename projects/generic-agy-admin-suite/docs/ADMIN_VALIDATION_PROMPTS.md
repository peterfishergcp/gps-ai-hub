# AGY Admin Center - Admin Validation & Test Prompts (`v1.6.0`)

All prompts below are **read-only or dry-run first** and pause for explicit confirmation before changing any GCP resource.

1. **Setup & Provisioning (Strict Least-Privilege Dry-Run):**  
   `/admin-project-bootstrap Inspect my active GCP project read-only and print the strict least-privilege dry-run provisioning plan for agyapp-runtime and agy-cloudrun-deployers (do NOT execute any mutations yet).`
2. **Security & Permissions (Read-Only):**  
   `/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on my active project.`
3. **Entra ID WIF Setup (Read-Only Check):**  
   `/admin-wif-entra-setup List existing Workforce Identity Pools in my org and verify 1-provider IAP compliance.`
4. **Model Lifecycle (Read-Only `_AllSpans` SQL):**  
   `/admin-model-lifecycle Generate the Cloud Trace _AllSpans query for my project to find active agents pinned to a model before disabling it.`
5. **SharePoint Day-0 Pre-Flight (Read-Only PowerShell):**  
   `/admin-sharepoint-preflight Generate the read-only 5-section PowerShell script to check nested SPWeb subsites and Read-first Sites.Selected roles.`
6. **Project-Wide Adoption & GE Metrics Snapshot:**  
   `/admin-adoption-dashboard Collect read-only Adoption, Developer Tools, Usage & Spend, Managed Users, Data Stores, and IAM telemetry and write directly to ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<YOUR_PROJECT_ID>.json.`
7. **Incremental Updater (Pinned Tag Dry-Run):**  
   `/agy-admin-update Run with --dry-run --ref agy-admin-v1.6.0 to verify SHA-256 manifest connectivity.`
8. **Reseller Per-User Spend Caps (Read-Only Discovery & Monitor-First Dry-Run):**  
   `/admin-user-spend-caps Inspect my project read-only (check inference_response logs, warn if jsonPayload.output is present, list deny policies, check roles/iam.denyAdmin) and walk through the monitor-first dry-run plan.`
