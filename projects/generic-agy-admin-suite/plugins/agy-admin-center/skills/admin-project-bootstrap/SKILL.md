---
name: admin-project-bootstrap
description: Provisions a billing-linked GCP project for multi-user Cloud Run + Identity-Aware Proxy (IAP) and Data Platform self-service (Firestore/Firebase, Cloud SQL PostgreSQL, Secret Manager, BigQuery) using least-privilege Security Group IAM bindings, a pre-bound shared runtime service account (agyapp-runtime), and an auto-generated Antigravity Templates Google Drive handoff doc for end users running /deploy-cloudrun. Trigger on /admin-project-bootstrap, "bootstrap project for cloud run", "provision deployer security group", "set up project IAM for Antigravity users", or "create Antigravity Templates handoff doc". Don't use for granting roles/owner or roles/editor, creating GCP billing accounts, or deploying an individual end-user app (use /deploy-cloudrun).
---

# Admin Project Bootstrap (Cloud Run + IAP + Data Platform Multi-User Runbook)

**Category:** Setup & Provisioning | **Risk Level:** Mutating (Dry-Run + Explicit Admin Confirmation Required) | **Origin:** `PF-AGY-ADMIN`

Turns multi-user GCP project provisioning into an idempotent, least-privilege workflow with zero `roles/owner` or `roles/editor` bindings and closes the loop by generating the exact **`Antigravity Templates`** config doc that end users read during `/deploy-cloudrun`.

## Step 1: Collect & Verify Target Parameters (Mandatory Stop if Blank)
Ask the IT Admin for these 4 values before proposing commands (never reuse hardcoded example IDs):
1. `<YOUR_PROJECT_ID>` - Target billing-linked GCP Project ID.
2. `<YOUR_REGION>` - Target Cloud Run, Cloud SQL & Artifact Registry region (e.g., `us-east4` or `us-central1`).
3. `<YOUR_DOMAIN>` - Target Google Workspace / Entra-synced identity domain.
4. `<DEPLOYER_GROUP_EMAIL>` - Security group email (default: `agy-cloudrun-deployers@<YOUR_DOMAIN>`) + optional initial member emails.
5. **Project Profile:** Ask whether this is a **Dedicated App Sandbox Project** (full 15-role self-service matrix below) or a **Strict Production Project** (recommend separating `roles/storage.admin`, `roles/secretmanager.admin`, and `roles/iam.serviceAccountAdmin` to resource/folder-scoped IT roles instead of project-wide bindings).

## Step 2: Leaf Syntax Validation & Read-Only Pre-Flight
Validate leaf syntax (`gcloud help services enable`, `gcloud help iam service-accounts create`, `gcloud help identity groups create`, `gcloud help projects add-iam-policy-binding`) and inspect current state read-only:
- Confirm active admin identity (`gcloud auth list --filter=status:ACTIVE --format="value(account)"`).
- Confirm `<YOUR_PROJECT_ID>` exists and capture `PROJECT_NUMBER` (`gcloud projects describe "<YOUR_PROJECT_ID>" --format="value(projectNumber)"`).
- Check whether `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com` and `<DEPLOYER_GROUP_EMAIL>` already exist.

## Step 3: Dry-Run Plan & Stop-and-Confirm Checkpoint
Print the complete parameterized plan below and **STOP for explicit Admin approval** before running any mutating step:

### 3A. Enable Core + Optional Data Platform APIs (Once per Project)
- **Core APIs:** `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `iap.googleapis.com`, `cloudidentity.googleapis.com`
- **Optional Data APIs (enable only what the team needs):** `firestore.googleapis.com`, `firebase.googleapis.com`, `firebaserules.googleapis.com`, `sqladmin.googleapis.com`, `secretmanager.googleapis.com`, `bigquery.googleapis.com`
- Ensure the IAP service agent exists (`gcloud beta services identity create --service=iap.googleapis.com --project="<YOUR_PROJECT_ID>"`).
- For hardened orgs requiring explicit Cloud Build SA grants, bind `roles/cloudbuild.builds.builder`, `roles/artifactregistry.writer`, `roles/storage.objectViewer`, and `roles/logging.logWriter` to `serviceAccount:<PROJECT_NUMBER>@cloudbuild.gserviceaccount.com`.

### 3B. Pre-Create Shared Least-Privilege Runtime Service Account (`agyapp-runtime`)
Pre-binding `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com` allows non-admin staff to deploy apps connected to Firestore, Cloud SQL, and BigQuery without needing project-wide `setIamPolicy`:
- Bind strictly: `roles/datastore.user`, `roles/cloudsql.client`, `roles/cloudsql.instanceUser`, `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`.

### 3C. Create / Sync Deployers Security Group & Bind Least-Privilege Roles
Create security group `<DEPLOYER_GROUP_EMAIL>` (`--group-type=security`) if absent, add initial members idempotently, and bind to `group:<DEPLOYER_GROUP_EMAIL>` (never individual emails):
- **Core Cloud Run + IAP (9 roles):** `roles/run.admin`, `roles/cloudbuild.builds.editor`, `roles/artifactregistry.admin`, `roles/storage.admin`, `roles/iam.serviceAccountAdmin`, `roles/iam.serviceAccountUser`, `roles/iap.admin`, `roles/serviceusage.serviceUsageConsumer`, `roles/logging.viewer`
- **Optional Data Platform (6 roles):** `roles/datastore.owner`, `roles/firebase.admin`, `roles/cloudsql.admin`, `roles/secretmanager.admin`, `roles/bigquery.dataOwner`, `roles/bigquery.jobUser`
- *Cross-Domain Note:* If members or the group belong to another domain under Domain Restricted Sharing (`constraints/iam.allowedPolicyMemberDomains`), add that domain's Google Workspace Customer ID to the org policy allow-list first.

## Step 4: Verify & Generate End-User `Antigravity Templates` Handoff
1. Run read-only verification (`gcloud identity groups memberships list` and `gcloud projects get-iam-policy "<YOUR_PROJECT_ID>" --flatten="bindings[].members" --filter="bindings.members:group:<DEPLOYER_GROUP_EMAIL>" --format="table(bindings.role,bindings.members)"`).
2. Generate the ready-to-share **`Antigravity Templates`** Drive document content for end users:
   ```markdown
   * Project ID: <YOUR_PROJECT_ID>
   * Region: <YOUR_REGION>
   * Access Mode: iap
   * Authorized Principals / Entra Groups (if internal/IAP): @<YOUR_DOMAIN>
   * Runtime Service Account: agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com
   * Create Service Account if Missing?: no
   ```
   Remind users to sign in once at `https://console.cloud.google.com/` (avoids `UREQ_TOS_NOT_ACCEPTED`), run `gcloud auth login` + `gcloud config set project "<YOUR_PROJECT_ID>"`, choose a unique service name per user, and run `/deploy-cloudrun`.
3. Append an entry to `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
- Remove a user: `gcloud identity groups memberships delete --group-email="<DEPLOYER_GROUP_EMAIL>" --member-email="<USER_EMAIL>" --quiet`
- Revoke group IAM roles: loop `gcloud projects remove-iam-policy-binding "<YOUR_PROJECT_ID>" --member="group:<DEPLOYER_GROUP_EMAIL>" --role="<ROLE>" --quiet`
- Disable or delete runtime SA only after confirming zero active Cloud Run services reference `agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com`.
