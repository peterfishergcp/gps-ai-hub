---
name: admin-deploy-dashboards
description: Deploys the bundled zero-dependency browser-only Admin Dashboards web app (assets/admin-dashboards/) to Google Cloud Run behind Identity-Aware Proxy (IAP) using a dedicated strictly read-only service account (admin-dashboards-ro with roles/viewer and roles/serviceusage.serviceUsageConsumer only) so IT Admins can open live Adoption, Developer Metrics, Org Pooled WTU (ratev2), Usage & Spend, Managed Users, Data Stores, Security & IAM, and Tokenomics / Spend-Cap v2 dashboards directly in Chrome or Edge with zero local gcloud, proxy, or CA setup. Trigger on /admin-deploy-dashboards, "deploy browser admin dashboards", "deploy cloud run admin dashboards", "zero-gcloud admin dashboard", or "browser-only admin center". Don't use for deploying public unauthenticated Cloud Run services, granting roles/owner or roles/editor, or deploying end-user business apps (use /deploy-cloudrun).
---

# Deploy Browser-Only Admin Dashboards on Cloud Run + IAP (`/admin-deploy-dashboards`)

**Category:** Analytics & Dashboards | **Risk Level:** Dry-Run + Explicit Confirm | **Origin:** `PF-WV-ADMIN`

Use this playbook when IT Admins want a single corporate browser URL behind **Identity-Aware Proxy (IAP)** for live read-only **Admin Dashboards + Security + Tokenomics** — eliminating local `gcloud`, corporate TLS proxy/CA workarounds, and workstation CLI installs.

- **Bundled Zero-Dependency App:** [`assets/admin-dashboards/`](assets/admin-dashboards/) (Node.js 22+, zero npm dependencies, strict CSP, zero unsafe DOM sinks, keyless Cloud Run Metadata Server auth, non-root `USER node` container).
- **Default Strictly Read-Only Posture:** Runtime SA `admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com` receives **only** `roles/viewer` and `roles/serviceusage.serviceUsageConsumer` on `<YOUR_PROJECT_ID>` (never the Default Compute SA, never `--allow-unauthenticated`).
- **Live Telemetry Included:** Multi-region Discovery Engine (`global` + `us`) seats/users/engines/data stores, Cloud Monitoring `ratev2` Org Pooled WTU % + floating 7-day reset clock (Enterprise Plus & Standard), Cloud Run v2 + IAP posture, IAM primitive-role drift, Cloud Billing + Budgets, parameterized BigQuery `_AllSpans` (`maximumBytesBilled: 1 GB`), Cloud Logging fallback, and Firestore `agy-spend-caps` Spend-Cap v2 telemetry (Pacific Time billing cycle, Weekly In-Quota $, Monthly Overage/3P $, Reset Offset $, Effective Meter $, Cap Reason badges, and opt-in fail-closed 1-click Unblock).
- **Privacy Notice:** `Metadata-only logging (no prompts, code or responses; includes each user's email)`.

## Step 1: Read-Only Discovery & Leaf Syntax Validation
Run strictly read-only checks before proposing any mutation:
1. Validate installed `gcloud` leaf syntax (`--iap` flag support):
   ```bash
   gcloud help run deploy
   ```
   *(If `--iap` is under `beta` in the admin's `gcloud` version, validate with `gcloud help beta run deploy`.)*
2. Check enabled APIs and whether `admin-dashboards` or `admin-dashboards-ro` already exists read-only:
   ```bash
   gcloud services list --enabled --project="<YOUR_PROJECT_ID>" --filter="config.name:(run.googleapis.com OR cloudbuild.googleapis.com OR artifactregistry.googleapis.com OR iap.googleapis.com OR monitoring.googleapis.com)"
   gcloud run services list --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>"
   gcloud iam service-accounts list --project="<YOUR_PROJECT_ID>" --filter="email:admin-dashboards-ro@"
   ```
3. Optional local verification of the bundled app (17 unit tests, zero npm packages):
   ```bash
   node --test assets/admin-dashboards/test/*.test.mjs
   ```

## Step 2: Parameter Verification
Confirm every parameter explicitly with the IT Admin (never substitute example placeholders):
- `<YOUR_PROJECT_ID>`: target GCP project (matches `^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)
- `<YOUR_REGION>`: Cloud Run region (for example `us-east4` or `us-central1`)
- `<ADMIN_MEMBER>`: IAP-authorized admin principal (`group:wv-it-admins@<YOUR_DOMAIN>`, `user:admin@<YOUR_DOMAIN>`, or Entra ID WIF `principalSet://iam.googleapis.com/locations/global/workforcePools/<YOUR_WIF_POOL_ID>/group/<YOUR_ENTRA_GROUP_OBJECT_ID>`)
- **Optional Opt-In 1-Click Spend-Cap v2 Unblock** *(OFF by default — stays Read-Only Mode `HTTP 403` unless explicitly enabled)*:
  - `<SPEND_CAP_SERVICE_URL>`: private `agy-spend-cap` Cloud Run origin (`HTTPS *.run.app`, no path)
  - `<ADMIN_EMAILS>`: comma-separated IAP admin emails matching `ADMIN_EMAILS` on `agy-spend-cap`

## Step 3: Dry-Run Plan, Rollback Commands & Stop-and-Confirm
Print the exact parameterized commands from [`assets/admin-dashboards/README.md`](assets/admin-dashboards/README.md) **plus** the Rollback Procedure below, then **STOP and wait for explicit human confirmation** before executing any mutating command.

Key deployment steps & gotchas to highlight:
1. **Stage ignore files before deploying:** Because plugin manifest safety excludes dotfiles, copy the bundled ignore files into place inside your working copy of `assets/admin-dashboards/` (for example in Google Cloud Shell or an admin workstation):
   ```bash
   cp gcloudignore.txt .gcloudignore
   cp dockerignore.txt .dockerignore
   ```
2. **Create dedicated read-only runtime SA (`admin-dashboards-ro`)** and grant **only** `roles/viewer` and `roles/serviceusage.serviceUsageConsumer` (`--condition=None`) on `<YOUR_PROJECT_ID>`. *(Optional: add `roles/bigquery.jobUser` only if BigQuery `_AllSpans` SQL queries are desired.)*
3. **Deploy directly from source (zero local Docker) with native Cloud Run IAP:**
   ```bash
   gcloud run deploy admin-dashboards \
     --source . \
     --region="<YOUR_REGION>" \
     --project="<YOUR_PROJECT_ID>" \
     --service-account="admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
     --no-allow-unauthenticated \
     --iap \
     --min-instances=0 \
     --max-instances=3 \
     --memory=512Mi \
     --cpu=1 \
     --set-env-vars="DEFAULT_PROJECT_ID=<YOUR_PROJECT_ID>,DEFAULT_REGION=<YOUR_REGION>" \
     --quiet
   ```
4. **Grant `roles/iap.httpsResourceAccessor`** to `<ADMIN_MEMBER>` via `gcloud iap web add-iam-policy-binding --resource-type=cloud-run --service=admin-dashboards --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>" --member="<ADMIN_MEMBER>" --role="roles/iap.httpsResourceAccessor" --quiet`.
5. **Optional 1-Click Spend-Cap v2 Unblock (strictly opt-in):** Only if requested, grant `admin-dashboards-ro` `roles/run.invoker` on the private `agy-spend-cap` Cloud Run service and set `--update-env-vars="SPEND_CAP_SERVICE_URL=...,ADMIN_EMAILS=..."` on `admin-dashboards`. The dashboard enforces IAP caller check + `X-Requested-With: agy-finops` + same-origin check and forwards OIDC-authenticated `POST /admin/unblock` (`{ user, reason, resetScope }`).
6. **Verify live:** Open the Cloud Run Service URL in Chrome/Edge (note: Google Frontend reserves `/healthz` on `.run.app`, so external checks hit `/api/health` while container probes use `/healthz`).

## Step 4: Local Change-Control Ledger
After any approved deployment completes, append a timestamped entry (UTC timestamp, active `gcloud` account, `<YOUR_PROJECT_ID>`, `/admin-deploy-dashboards`, deployed revision & service URL, IAP principal bound, Read-Only vs Opt-In Unblock mode, and rollback commands) to `~/.gemini/antigravity/plugin_data/wv-admin/audit/admin_audit_log.md`.

## Rollback Procedure
- **Disable opt-in 1-click Unblock (return strictly to Read-Only Mode):**
  ```bash
  gcloud run services update admin-dashboards --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>" --remove-env-vars="SPEND_CAP_SERVICE_URL,ADMIN_EMAILS" --quiet
  ```
- **Revert to a prior Cloud Run revision:**
  ```bash
  gcloud run revisions list --service=admin-dashboards --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>"
  gcloud run services update-traffic admin-dashboards --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>" --to-revisions="<PRIOR_REVISION>=100" --quiet
  ```
- **Full teardown (reverse order):**
  ```bash
  gcloud run services delete admin-dashboards --region="<YOUR_REGION>" --project="<YOUR_PROJECT_ID>" --quiet
  gcloud projects remove-iam-policy-binding "<YOUR_PROJECT_ID>" --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" --role="roles/viewer" --quiet
  gcloud projects remove-iam-policy-binding "<YOUR_PROJECT_ID>" --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" --role="roles/serviceusage.serviceUsageConsumer" --quiet
  gcloud iam service-accounts delete "admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" --project="<YOUR_PROJECT_ID>" --quiet
  ```
