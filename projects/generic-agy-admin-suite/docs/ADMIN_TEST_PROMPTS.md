# AGY Admin Center - Admin Validation & Test Prompts (`v1.0.0`)

All prompts below are **read-only or dry-run first** and pause for explicit confirmation before changing any GCP resource.

1. **Setup & Provisioning (Dry-Run):**  
   `/admin-project-bootstrap Inspect my active GCP project read-only and print the full dry-run provisioning plan for agyapp-runtime and agy-cloudrun-deployers (do NOT execute any mutations yet).`
2. **Security & Permissions (Read-Only):**  
   `/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on my active project.`
3. **Entra ID WIF Setup (Read-Only Check):**  
   `/admin-wif-entra-setup List existing Workforce Identity Pools in my org and verify provider counts so we avoid IAP HTTP 400 Error 701.`
4. **Model Lifecycle (Read-Only `_AllSpans` SQL):**  
   `/admin-model-lifecycle Generate the Cloud Trace _AllSpans query for my project to find active agents pinned to a model before disabling it in Feature Management.`
5. **SharePoint Day-0 Pre-Flight (Read-Only PowerShell):**  
   `/admin-sharepoint-preflight Generate the read-only 5-section PowerShell script to check for nested SPWeb subsites and exact Sites.Selected roles.`
6. **Project-Wide Adoption Dashboard:**  
   `/admin-adoption-dashboard Build a standalone serverless HTML dashboard tracking Provisioned -> Active -> MAU activation and IAM hygiene.`
7. **Incremental Updater (Dry-Run):**  
   `/agy-admin-update Run with --dry-run to verify SHA-256 manifest connectivity.`
