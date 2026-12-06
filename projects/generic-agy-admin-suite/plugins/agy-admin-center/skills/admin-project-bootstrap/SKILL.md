---
name: admin-project-bootstrap
description: Provisions a billing-linked GCP project for multi-user Cloud Run + Identity-Aware Proxy (IAP) and Data Platform self-service using a Strict Least-Privilege Default (resource-scoped iam.serviceAccountUser on agyapp-runtime only, mandatory Org Policies blocking public Cloud Run, zero owner/editor/iam.serviceAccountAdmin on deployer groups) and generates Layer 3 agency-config.json & Antigravity Templates config for /deploy-cloudrun. Trigger on /admin-project-bootstrap, "bootstrap project for cloud run", "provision deployer security group", "set up project IAM for Antigravity users", or "create Antigravity Templates handoff doc". Don't use for granting roles/owner or roles/editor, creating GCP billing accounts, or deploying an individual end-user app (use /deploy-cloudrun).
---

# Admin Project Bootstrap (Strict Least-Privilege Cloud Run + IAP Runbook)

**Category:** Setup & Provisioning | **Risk Level:** Mutating (Dry-Run + Explicit Admin Confirmation Required) | **Origin:** `PF-AGY-ADMIN`

Turns multi-user GCP project provisioning into an idempotent workflow anchored on a **Strict Least-Privilege Default** with zero `roles/owner`, zero `roles/editor`, resource-scoped `actAs` on `agyapp-runtime`, and Org Policies blocking unauthenticated Cloud Run exposure.

## Step 1: Collect & Verify Target Parameters (Mandatory Stop if Blank)
Ask the IT Admin for these values before proposing commands (never reuse hardcoded example IDs):
1. `<YOUR_PROJECT_ID>` - Target billing-linked GCP Project ID (6-30 lowercase letters, digits, or hyphens).
2. `<YOUR_REGION>` - Target Cloud Run & Artifact Registry region (e.g., `us-east4` or `us-central1`).
3. `<YOUR_DOMAIN>` - Target Google Workspace / Entra-synced identity domain.
4. `<DEPLOYER_GROUP_EMAIL>` - Security group email (default: `agy-cloudrun-deployers@<YOUR_DOMAIN>`).
5. **Security Profile (Default: Strict Least-Privilege):**
   - **Strict Least-Privilege Default (Recommended for Production & Hardened Zone 2):** Binds `roles/run.developer`, `roles/cloudbuild.builds.editor`, repo-scoped `roles/artifactregistry.writer`, **SA-resource-scoped** `roles/iam.serviceAccountUser` on `agyapp-runtime` only, `roles/serviceusage.serviceUsageConsumer`, and `roles/logging.viewer` + Org Policies `constraints/run.allowedIngress` and `constraints/iam.allowedPolicyMemberDomains`.
   - **Optional Zone 2 Self-Service Sandbox (Non-Production Only):** Adds bucket-scoped `roles/storage.objectUser`, dataset-scoped `roles/bigquery.dataViewer`, `roles/bigquery.jobUser`, `roles/datastore.user`, and secret-level `roles/secretmanager.secretAccessor`. **Never** grants `roles/iam.serviceAccountAdmin`, project-wide `roles/secretmanager.admin`, or project-wide `roles/storage.admin` to end-user deployers (keep those IT Bootstrap-Only via JIT/PAM).

## Step 2: Leaf Syntax Validation & Read-Only Pre-Flight
Validate leaf syntax (`gcloud help services enable`, `gcloud help iam service-accounts create`, `gcloud help iam service-accounts add-iam-policy-binding`, `gcloud help identity groups create`, `gcloud help projects add-iam-policy-binding`) and inspect live state read-only:
- Confirm active admin identity (`gcloud auth list --filter=status:ACTIVE --format="value(account)"`).
- Confirm `<YOUR_PROJECT_ID>` exists and capture `PROJECT_NUMBER`.
- Check whether `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com` and `<DEPLOYER_GROUP_EMAIL>` already exist.

## Step 3: Dry-Run Plan & Stop-and-Confirm Checkpoint
Print the complete parameterized plan and **STOP for explicit Admin approval** before running any mutating step:

### 3A. Enable Required APIs & Org Policy Guardrails
- **Core APIs:** `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `iap.googleapis.com`, `cloudidentity.googleapis.com`
- **Optional Data APIs:** `firestore.googleapis.com`, `sqladmin.googleapis.com`, `secretmanager.googleapis.com`, `bigquery.googleapis.com`
- Create IAP service identity (`gcloud beta services identity create --service=iap.googleapis.com --project="<YOUR_PROJECT_ID>"`).
- Verify Org Policies `constraints/run.allowedIngress` (internal / load-balancer only) and `constraints/iam.allowedPolicyMemberDomains` (blocks `allUsers` / `allAuthenticatedUsers`).

### 3B. Pre-Create Shared Least-Privilege Runtime Service Account (`agyapp-runtime`)
Bind strictly data-plane roles to `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com`:
- `roles/datastore.user`, `roles/cloudsql.client`, `roles/cloudsql.instanceUser`, `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`.

### 3C. Bind Deployer Security Group (Strict Least-Privilege Default)
1. Bind on `<YOUR_PROJECT_ID>` to `group:<DEPLOYER_GROUP_EMAIL>`:
   - `roles/run.developer`, `roles/cloudbuild.builds.editor`, `roles/serviceusage.serviceUsageConsumer`, `roles/logging.viewer`
2. Bind **resource-scoped** `roles/iam.serviceAccountUser` ONLY on `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com` (never at project scope!):
   ```bash
   gcloud iam service-accounts add-iam-policy-binding "agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
     --project="<YOUR_PROJECT_ID>" \
     --member="group:<DEPLOYER_GROUP_EMAIL>" \
     --role="roles/iam.serviceAccountUser"
   ```
3. Bind `roles/artifactregistry.writer` on the `cloud-run-source-deploy` repository only.
4. Keep `roles/iap.admin`, `roles/iam.serviceAccountAdmin`, and `roles/secretmanager.admin` restricted to IT Admins (JIT/PAM bootstrap only).

## Step 4: Verify & Export Layer 3 Zero-Code Customer Config
1. Verify group membership and IAM bindings read-only.
2. Export Layer 3 `agency-config.json` (MDM-ready) and the fallback `Antigravity Templates` Drive config (scoping IAP explicitly to `group:<DEPLOYER_GROUP_EMAIL>`, not the whole domain unless explicitly approved).
3. Append an entry to `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
- Remove a user: `gcloud identity groups memberships delete --group-email="<DEPLOYER_GROUP_EMAIL>" --member-email="<USER_EMAIL>" --quiet`
- Revoke SA-scoped `actAs`: `gcloud iam service-accounts remove-iam-policy-binding "agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" --member="group:<DEPLOYER_GROUP_EMAIL>" --role="roles/iam.serviceAccountUser" --quiet`
- Revoke project-level roles via `gcloud projects remove-iam-policy-binding`.
