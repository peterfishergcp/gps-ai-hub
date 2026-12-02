---
name: deploy-cloudrun
description: Builds, hardens, publishes, updates, and takes down internal web apps, websites, team trackers, forms, dashboards, APIs, and MCP services on Google Cloud Run directly from source (zero local Docker required) for non-technical business staff and engineers alike. Reads IT deployment settings from Google Drive's "Antigravity Templates" folder, abstracts away cloud/database/IAM choices behind plain-English outcome questions, enforces internal-only SSO/IAP access, and handles clean teardown. Trigger ONLY when the user explicitly names the cloud or Cloud Run - /deploy-cloudrun, "deploy to Cloud Run", "deploy this to the cloud", "publish my website to the cloud", "publish this to Cloud Run", "create a Cloud Run deployment", "containerize this service", "take down my cloud website", "unpublish my cloud website", or "tear down the Cloud Run service". Don't use for generic "share this", "put this online", "build a website", "make a form", or "create a team tracker" requests that do not name the cloud or Cloud Run (keep those local in WV Preview or in Google Drive).
---

# Business-Friendly Internal Web Publishing & Cloud Run Deployment (`/deploy-cloudrun`)

Turn dashboards, websites, forms, team trackers, APIs, and MCP services into **live, internal-only web links** cleanly from corporate laptops with **zero local Docker**—abstracting away all cloud, container, database, and IAM complexity so non-technical business staff only answer simple outcome questions while IT security and architecture guardrails are enforced automatically underneath.

> **Core UX Principle — Plain English Throughout:**
> Hide `gcloud` commands, Project IDs, regions, service accounts, container builds, IAM bindings, and database terminology from the user unless they explicitly ask for technical details or specify overrides.
>
> **Activation Scope — Explicit Cloud Requests Only:**
> Run this skill only when the user explicitly asks to deploy to Cloud Run or publish to the cloud (or invokes `/deploy-cloudrun`). For generic requests such as `"share this"`, `"put this online"`, `"build a website"`, or `"make a tracker for my team"` that do not name the cloud, **stay local**: keep the deliverable as a rendered preview in **WV Preview** or share the file through Google Drive (via the built-in Google Drive connector), and mention once, in one sentence, that a live internal link is available by saying `"publish my website to the cloud"`. Never start a Cloud Run deployment from a generic share request.

---

## Step 1: Plain-English Outcome Intake (Ask at Most 2 Questions—Only If Unclear)

Once the user has explicitly asked to publish to the cloud (e.g., `"deploy this to Cloud Run"`, `"publish my website to the cloud"`)—whether they are starting from scratch or publishing an existing local deliverable—ask **only** the questions below that are not already answered in their request:

1. **Who inside the organization should have access?**
   - Default to everyone in the agency/domain configured in `Antigravity Templates`, or specific internal colleagues/groups if they name them.
   - **STRICT INTERNAL-ONLY GUARDRAIL (NO PUBLIC ACCESS):** Self-service publishing is currently restricted to **internal agency/state audiences only** (protected by SSO via Cloud Run native IAP). **Never** pass `--allow-unauthenticated`. If the user asks to make a site public or citizen-facing, politely explain that self-service publishing is currently limited to internal staff and direct them to IT/Security for public-facing portals.
2. **Does it need to save or update information over time, or is it a read-only view/site?**
   - Skip this question when the answer is already obvious (e.g., sharing an existing static dashboard/flyer = read-only; building a request form or team tracker = saves data).

---

## Step 2: Silent Configuration Discovery & Architecture Selection

Resolve all technical choices silently—**never voluntarily present cloud, IAM, or database choices to the user**:

1. **Read IT Deployment Config from Google Drive (`Antigravity Templates`):**
   - Check the user's **`Antigravity Templates`** folder in Google Drive (via the built-in Google Drive connector) for a deployment configuration document (matching the bundled template at `./references/cloud_run_deployment_template.md`) containing:
     - `Project ID` (`${PROJECT_ID}`)
     - `Region` (`${REGION}`, default `us-east4` Northern Virginia for West Virginia proximity)
     - `Access Mode` (enforce `iap` for internal web apps)
     - `Authorized Principals / Entra Groups` (e.g., `domain:${DOMAIN}` or `group:team@${DOMAIN}`)
     - `Runtime Service Account` (e.g., `wvapp-runtime@${PROJECT_ID}.iam.gserviceaccount.com`)
     - `Create Service Account if Missing?` (`yes` | `no`)
     - `Service Name` *(optional)*
2. **Service Naming:**
   - If the `Antigravity Templates` document specifies a `Service Name`, use it.
   - Otherwise, auto-generate a unique service name combining the app topic and the user's email prefix (e.g., `mountain-state-ready-jdoe`, lowercase alphanumeric and hyphens, max 63 characters) so multiple users sharing one project never overwrite each other.
3. **Silent Architecture & Data Layer Selection:**
   Choose the best fit based on the user's requirements—and evolve/migrate the architecture later if their needs change—without asking the user to pick a database:
   - **Read-only website, flyer, deck, or snapshot dashboard:** Lightweight non-root static/Node server container with no database.
   - **Lightweight/collaborative apps that save or edit records (forms, team trackers, intake logs, status boards):** **Firestore** (serverless, zero instance provisioning, works out of the box with `wvapp-runtime`).
   - **Structured relational records requiring strict transactional integrity or complex multi-table joins:** **Cloud SQL (PostgreSQL)**.
   - **Read-heavy analytics, large datasets, or existing agency reporting tables:** **BigQuery** (parameterized read-only SQL with `maximumBytesBilled` cost caps).
4. **First-Time User Friction Handling (Plain English Only):**
   - **Missing `Antigravity Templates` config doc:** Tell the user in plain English that their publishing setup document wasn't found in their `Antigravity Templates` Google Drive folder, and offer to create a blank copy from `./references/cloud_run_deployment_template.md` (or ask them to add the filled-out template shared by IT).
   - **`gcloud` not installed:** Tell the user in one plain-English sentence that publishing to the cloud needs Google's command-line tool (Google Cloud CLI), and with their OK install it from Google's official installer only (`https://cloud.google.com/sdk/docs/install`—never a third-party mirror or package). If the install is blocked by device policy or needs admin rights the user does not have, stop, keep the deliverable local (WV Preview or Google Drive), and tell them to ask IT to install the Google Cloud CLI—never work around the restriction.
   - **Not signed in to `gcloud`:** Follow the **`/connect-google-cloud`** skill to guide the user through the one-click browser sign-in (with the OS-specific terminal cheat sheet if sandbox mode blocks the browser popup), then tell them to continue.
   - **`UREQ_TOS_NOT_ACCEPTED` error:** Tell the user to open `https://console.cloud.google.com/` once, sign in with their work account to accept the one-time terms of service, and let you know when done.

---

## Step 3: 1-Line Plain-English Confirmation Before Publishing

Before executing `gcloud run deploy`, confirm in **one plain-English sentence** what is about to be published and who will be able to access it—without exposing `Project ID`, `Region`, `Service Name`, `Runtime Service Account`, or IAM flags:

> *Example:* `Ready to publish "Mountain State Ready Dashboard" for everyone at @agency.gov — go ahead?`

---

## Step 4: Mandatory Pre-Deploy Hardening Checklist (Enforce Silently Every Time!)

1. **`.gcloudignore` & `.dockerignore` Present:**
   - Exclude `.env`, `.env.*`, `*.pem`, `*.key`, `*credentials*.json`, `.git/`, and `node_modules/` / `.venv/` so local secrets never upload to Cloud Build staging buckets.
2. **Never Use the Default Compute Service Account:**
   - Attach the IT-pre-bound shared runtime service account (`wvapp-runtime@${PROJECT_ID}.iam.gserviceaccount.com` when `Create Service Account if Missing?: no`) or a dedicated `<service>-sa@${PROJECT_ID}.iam.gserviceaccount.com` (when `Create Service Account if Missing?: yes`).
   - Prefer the IT-pre-bound shared runtime SA when connecting to Firestore, Cloud SQL, or BigQuery so non-admin deployers never need project-wide `resourcemanager.projects.setIamPolicy`.
   - **NEVER** use `*-compute@developer.gserviceaccount.com` and **NEVER** pass `--allow-unauthenticated`.
3. **Secrets via Secret Manager Only (`--set-secrets`):**
   - Never pass API keys, database passwords, or OAuth secrets inline via `--set-env-vars`. Use `--set-secrets="DB_PASS=my-secret:latest"` or keyless Google Cloud ADC / Cloud Run Metadata Server tokens.
4. **Non-Root Container, `PORT` Binding & HTTPS Cookies:**
   - Ensure `Dockerfile` runs as an unprivileged user (`USER node` / `USER nonroot`) and listens on `process.env.PORT || 8080` (`127.0.0.1` locally during dev tests; `0.0.0.0` inside Cloud Run when `K_SERVICE` is set).
   - Upgrade session cookies to `__Host-` with `Secure` when `K_SERVICE` is set (Cloud Run terminates TLS at HTTPS).
   - Avoid unsafe DOM sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) in generated frontend JS.
5. **Internal-Only Native IAP Deployment & Binding Workflow:**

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

# Deploy from source (zero local Docker required; internal-only native IAP)
gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --service-account="${RUNTIME_SA}" \
  --no-allow-unauthenticated \
  --iap \
  --quiet

# Bind IAP service agent + authorized internal domain/group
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

*(If the user specified particular colleagues or an internal group instead of the full domain, bind `user:<email>` or `group:<group-email>` to `roles/iap.httpsResourceAccessor` instead of `domain:${DOMAIN}`.)*

---

## Step 5: Plain-English Launch Summary

Once verified live (`HTTP/2 302` with `x-goog-iap-generated-response: true`), reply concisely in plain English—hiding CLI output, build logs, and IAM details:

- **Live Link:** clickable `https://...` URL
- **Who Can Access It:** plain-English description (e.g., *"Anyone at `@agency.gov` after signing in with their work account"*)
- **What's Next:** remind them they can ask anytime to make updates and republish, or say **"take down my cloud website"** to remove it cleanly.

---

## Step 6: Clean Teardown Procedure (`"take down my cloud website"`, `"unpublish my cloud website"`, `"tear down the Cloud Run service"`)

When asked to unpublish or tear down a site/app, confirm in **one plain-English sentence**, then remove the Cloud Run service and its Artifact Registry container package. **Only delete the runtime service account if it was created specifically for this service**—never delete an IT-managed shared runtime SA (such as `wvapp-runtime`):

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

Confirm in plain English once the link is offline and cleaned up.

---

## IT Admin Multi-User Provisioning Reference
For IT Admins onboarding a Cloud Identity security group (`${GROUP_EMAIL}`) onto a billing-linked project (without `roles/owner` or `roles/editor`):
- **Core APIs:** `run.googleapis.com`, `cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`, `iap.googleapis.com`, `cloudidentity.googleapis.com`
- **Optional Data Platform APIs:** `firestore.googleapis.com`, `firebase.googleapis.com`, `firebaserules.googleapis.com`, `sqladmin.googleapis.com`, `secretmanager.googleapis.com`, `bigquery.googleapis.com`
- **Core Deployer Group Roles:** `roles/run.admin`, `roles/cloudbuild.builds.editor`, `roles/artifactregistry.admin`, `roles/storage.admin`, `roles/iam.serviceAccountAdmin`, `roles/iam.serviceAccountUser`, `roles/iap.admin`, `roles/serviceusage.serviceUsageConsumer`, `roles/logging.viewer`
- **Optional Data Platform Group Roles:** `roles/datastore.owner`, `roles/firebase.admin`, `roles/cloudsql.admin`, `roles/secretmanager.admin`, `roles/bigquery.dataOwner`, `roles/bigquery.jobUser`
- **Shared Runtime SA (`wvapp-runtime`) Roles:** `roles/datastore.user`, `roles/cloudsql.client`, `roles/cloudsql.instanceUser`, `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`

> **Scope Note for IT Admins:** Grant these roles in a **dedicated self-service publishing project**, not a shared production project. `roles/iam.serviceAccountAdmin` is only needed when `Create Service Account if Missing?: yes`—omit it when using the shared runtime SA, and prefer granting `roles/iam.serviceAccountUser` on the `wvapp-runtime` service account itself rather than project-wide. Every app that runs as `wvapp-runtime` shares one data identity, so keep data of different sensitivity in separate projects.
