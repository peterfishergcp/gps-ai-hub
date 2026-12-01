---
name: deploy-cloudrun
description: Prepares, hardens, deploys, and tears down web apps, APIs, and MCP services on Google Cloud Run directly from source (gcloud run deploy --source . via remote Cloud Build—zero local Docker required) using deployment config docs in Google Drive's "Antigravity Templates" folder, non-root containers, least-privilege service accounts, native IAP, .gcloudignore, and Secret Manager. Trigger on /deploy-cloudrun, "deploy to Cloud Run", "containerize this service", "create a Cloud Run deployment", or "tear down the Cloud Run service".
---

# Zero-Docker Cloud Run Source Deployment (`/deploy-cloudrun`)

Deploy, update, and tear down services on **Google Cloud Run** cleanly from corporate laptops where **local Docker Desktop is not installed**—using Cloud Build remote source builds (`gcloud run deploy --source .`), Google Drive configuration templates, native Identity-Aware Proxy (IAP), and strict production hardening.

## Step 1: Resolve Deployment Configuration (`Antigravity Templates` on Google Drive)
1. **Check Google Drive First:** If the user references a Google Doc or does not pass explicit flags, check the **`Antigravity Templates`** folder in the user's Google Drive (via `gdrive`) for a deployment configuration document containing:
   - `Project ID` (`${PROJECT_ID}`)
   - `Region` (`${REGION}`, default `us-east4` Northern Virginia for West Virginia proximity)
   - `Access Mode` (`iap` | `iam` | `public`)
   - `Authorized Principals / Entra Groups` (e.g., `domain:${DOMAIN}` or `group:team@${DOMAIN}`)
   - `Runtime Service Account` (e.g., `wvapp-runtime@${PROJECT_ID}.iam.gserviceaccount.com`)
   - `Create Service Account if Missing?` (`yes` | `no`)
2. **Confirm Before Deploying:** Confirm target `${PROJECT_ID}`, `${REGION}`, `SERVICE_NAME` (use a unique per-user suffix when sharing one project), and auth mode before executing `gcloud run deploy`.
3. **New User Prerequisite (`UREQ_TOS_NOT_ACCEPTED`):** If `gcloud` fails with `UREQ_TOS_NOT_ACCEPTED`, instruct the user to sign in once at `https://console.cloud.google.com/` to accept the one-time Google Cloud Terms of Service.

## Step 2: Mandatory Pre-Deploy Hardening Checklist (Enforce Every Item!)
1. **`.gcloudignore` & `.dockerignore` Present:**
   - Exclude `.env`, `.env.*`, `*.pem`, `*.key`, `*credentials*.json`, `.git/`, and `node_modules/` / `.venv/` so local secrets never upload to Cloud Build staging buckets.
2. **Never Use the Default Compute Service Account:**
   - Attach a **dedicated least-privilege runtime service account** (`wvapp-runtime@${PROJECT_ID}.iam.gserviceaccount.com` when pre-bound by IT, or `<service>-sa@${PROJECT_ID}.iam.gserviceaccount.com` when `Create Service Account if Missing?: yes`).
   - Prefer an IT-pre-bound shared runtime SA when connecting to Firestore, Cloud SQL, or BigQuery so non-admin deployers never need project-wide `resourcemanager.projects.setIamPolicy`.
   - **NEVER** combine `--allow-unauthenticated` with `*-compute@developer.gserviceaccount.com`!
3. **Secrets via Secret Manager Only (`--set-secrets`):**
   - Never pass API keys, database passwords, or OAuth secrets inline via `--set-env-vars`. Use `--set-secrets="DB_PASS=my-secret:latest"` or keyless Google Cloud ADC / Cloud Run Metadata Server tokens.
4. **Non-Root Container, `PORT` Binding & HTTPS Cookies:**
   - Ensure `Dockerfile` runs as an unprivileged user (`USER node` / `USER nonroot`) and listens on `process.env.PORT || 8080` (`127.0.0.1` locally during dev tests; `0.0.0.0` inside Cloud Run when `K_SERVICE` is set).
   - Upgrade session cookies to `__Host-` with `Secure` when `K_SERVICE` is set (Cloud Run terminates TLS at HTTPS).
5. **Authentication Default (`--no-allow-unauthenticated` / Native `--iap`):**
   - Default internal agency tools and APIs to **IAM-authenticated (`--no-allow-unauthenticated`)** or **Cloud Run native IAP (`--no-allow-unauthenticated --iap`)** integrated with West Virginia's Entra-synced Google Identity domain/groups.
   - Only pass `--allow-unauthenticated` when deploying an intentionally public citizen web portal after security sign-off.

## Step 3: Canonical Deployment & IAP Binding Workflow

```bash
export PROJECT_ID="your-project-id"
export REGION="us-east4"
export DOMAIN="your-domain.com"
export SERVICE_NAME="your-service-name"
export RUNTIME_SA="wvapp-runtime@${PROJECT_ID}.iam.gserviceaccount.com"

# Optional: only if "Create Service Account if Missing?: yes" and SA does not exist
gcloud iam service-accounts create "${SERVICE_NAME}-sa" \
  --project="${PROJECT_ID}" \
  --display-name="${SERVICE_NAME} Runtime SA"

# Deploy from source (zero local Docker required)
gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --service-account="${RUNTIME_SA}" \
  --no-allow-unauthenticated \
  --iap \
  --quiet
```

When `Access Mode` is `iap`, grant the IAP service agent `roles/run.invoker`, grant the authorized domain/group `roles/iap.httpsResourceAccessor`, and verify the `302` IAP redirect:

```bash
export PROJECT_NUMBER=$(gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)")

gcloud run services add-iam-policy-binding "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role="roles/run.invoker" \
  --quiet

gcloud iap web add-iam-policy-binding \
  --project="${PROJECT_ID}" \
  --resource-type=cloud-run \
  --region="${REGION}" \
  --service="${SERVICE_NAME}" \
  --member="domain:${DOMAIN}" \
  --role="roles/iap.httpsResourceAccessor" \
  --quiet

# Verify IAP is active (expect HTTP/2 302 with x-goog-iap-generated-response: true)
curl -sI "https://${SERVICE_NAME}-${PROJECT_NUMBER}.${REGION}.run.app" | head -n 10
```

## Step 4: Clean Teardown Procedure
When asked to tear down a deployed service, remove the Cloud Run service and its Artifact Registry container package. **Only delete the runtime service account if it was created specifically for this service**—never delete an IT-managed shared runtime SA (such as `wvapp-runtime`):

```bash
gcloud run services delete "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --quiet

gcloud artifacts packages delete "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --location="${REGION}" \
  --repository=cloud-run-source-deploy \
  --quiet

# Only if a dedicated per-service SA was created for this deployment:
# gcloud iam service-accounts delete "${SERVICE_NAME}-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
#   --project="${PROJECT_ID}" --quiet
```

## IT Admin Multi-User Provisioning Reference
For IT Admins onboarding a Cloud Identity security group (`${GROUP_EMAIL}`) onto a billing-linked project (without `roles/owner` or `roles/editor`):
- **Core APIs:** `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `iap.googleapis.com`, `cloudidentity.googleapis.com`
- **Optional Data Platform APIs:** `firestore.googleapis.com`, `firebase.googleapis.com`, `firebaserules.googleapis.com`, `sqladmin.googleapis.com`, `secretmanager.googleapis.com`, `bigquery.googleapis.com`
- **Core Deployer Group Roles:** `roles/run.admin`, `roles/cloudbuild.builds.editor`, `roles/artifactregistry.admin`, `roles/storage.admin`, `roles/iam.serviceAccountAdmin`, `roles/iam.serviceAccountUser`, `roles/iap.admin`, `roles/serviceusage.serviceUsageConsumer`, `roles/logging.viewer`
- **Optional Data Platform Group Roles:** `roles/datastore.owner`, `roles/firebase.admin`, `roles/cloudsql.admin`, `roles/secretmanager.admin`, `roles/bigquery.dataOwner`, `roles/bigquery.jobUser`
- **Shared Runtime SA (`wvapp-runtime`) Roles:** `roles/datastore.user`, `roles/cloudsql.client`, `roles/cloudsql.instanceUser`, `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`
