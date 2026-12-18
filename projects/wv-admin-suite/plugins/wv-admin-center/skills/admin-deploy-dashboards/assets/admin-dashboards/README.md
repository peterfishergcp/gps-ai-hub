# Browser-Only Admin Dashboards on Cloud Run + IAP

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. Provided as-is under the Apache License 2.0. Review, test, and adapt to your agency's security, compliance, and operational requirements before deploying.

A **zero-external-dependency Node.js 22+ Cloud Run web application** that delivers live, read-only **Admin Center Dashboards, Security & IAM, and Tokenomics** directly in Chrome or Edge behind **Identity-Aware Proxy (IAP)**.

- **Zero Workstation Friction:** Admins open a single IAP-protected HTTPS URL in their browser — no local `gcloud`, no local Node/Python runtime, no Windows proxy/CA workarounds, and no service-account JSON keys.
- **Keyless Cloud Run Metadata Server Auth:** Fetches short-lived OAuth 2.0 tokens directly from the Cloud Run Metadata Server using a dedicated read-only service account (`admin-dashboards-ro`).
- **Default Read-Only Security Posture:** Runtime SA requires only `roles/viewer` and `roles/serviceusage.serviceUsageConsumer` on the target project (never the Default Compute SA, never `--allow-unauthenticated`).
- **Live Telemetry Included:**
  - **Adoption & Rollout / Managed Users / Data Stores:** Multi-region Discovery Engine (`global` + `us`) license configs, deduplicated user licenses, engines, and data stores.
  - **Developer Tools & Metrics:** Read-only parameterized BigQuery `_AllSpans` (`maximumBytesBilled: 1 GB`).
  - **Usage & Spend / Tokenomics:** Live Cloud Monitoring `ratev2` Org Pooled WTU % bars + floating 7-day reset countdown clocks (Enterprise Plus & Enterprise Standard), Cloud Billing + Budgets, per-user inference tokenomics (`businessaicode.googleapis.com/inference_response`), and Firestore `agy-spend-caps` Spend-Cap v2 telemetry (Pacific Time billing cycle, Weekly In-Quota $, Monthly Overage/3P $, Reset Offset $, Effective Meter $, Cap Reason badges, and GCDS/WIF guardrails).
  - **Security & IAM:** Cloud Run v2 + IAP posture and project IAM primitive-role drift audit.
  - **Opt-In 1-Click Unblock (Fail-Closed):** `POST /api/spend-caps/unblock` stays disabled (`HTTP 403` Read-Only Mode) unless both `SPEND_CAP_SERVICE_URL` (strictly validated `HTTPS *.run.app` origin) and `ADMIN_EMAILS` are explicitly configured.
- **Privacy Notice:** `Metadata-only logging (no prompts, code or responses; includes each user's email)`.

## Prerequisites & Local Tests

Run from the `admin-dashboards/` directory (or copy this folder into **Google Cloud Shell** so you need zero local CLI installs):

1. Stage the Cloud Build and Docker ignore files (bundled without leading dots for plugin manifest safety):
   ```bash
   cp gcloudignore.txt .gcloudignore
   cp dockerignore.txt .dockerignore
   ```
2. Optional local verification (Node 22+, zero `npm install` needed):
   ```bash
   node --test test/*.test.mjs
   ```

## Step-by-Step Deployment (Strict Least Privilege + IAP)

Replace `<YOUR_PROJECT_ID>`, `<YOUR_REGION>` (for example `us-east4` or `us-central1`), and `<ADMIN_MEMBER>` (for example `group:it-admins@agency.gov`, `user:admin@agency.gov`, or a Workforce Identity Federation `principalSet://...` group).

### 1. Create the Dedicated Read-Only Service Account
```bash
gcloud iam service-accounts create admin-dashboards-ro \
  --display-name="Admin Dashboards Read-Only Runtime" \
  --project="<YOUR_PROJECT_ID>" \
  --quiet
```

### 2. Grant Strictly Read-Only Project Roles (Zero Primitive Write Roles)
```bash
gcloud projects add-iam-policy-binding "<YOUR_PROJECT_ID>" \
  --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/viewer" \
  --condition=None \
  --quiet

gcloud projects add-iam-policy-binding "<YOUR_PROJECT_ID>" \
  --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/serviceusage.serviceUsageConsumer" \
  --condition=None \
  --quiet
```
> Optional: If you also want BigQuery `_AllSpans` or per-user BigQuery SQL execution from this dashboard, grant `roles/bigquery.jobUser` on `<YOUR_PROJECT_ID>` (`roles/viewer` already covers Cloud Monitoring `ratev2`, Discovery Engine, Cloud Run, IAM, Billing, Cloud Logging, and Firestore reads).

### 3. Deploy Directly from Source with Cloud Run + Native IAP (Zero Local Docker)
Validate your installed `gcloud` supports `--iap` (`gcloud help run deploy`), then deploy:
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
*(If your `gcloud` version places `--iap` under `gcloud beta run deploy`, validate with `gcloud help beta run deploy` and use `gcloud beta run deploy`.)*

### 4. Grant IAP Access to Authorized IT Admins
```bash
gcloud iap web add-iam-policy-binding \
  --resource-type=cloud-run \
  --service=admin-dashboards \
  --region="<YOUR_REGION>" \
  --project="<YOUR_PROJECT_ID>" \
  --member="<ADMIN_MEMBER>" \
  --role="roles/iap.httpsResourceAccessor" \
  --quiet
```
- **Google Identity example:** `--member="group:it-admins@your-agency.gov"` or `--member="user:admin@your-agency.gov"`
- **Entra ID / Workforce Identity Federation (WIF) example:** `--member="principalSet://iam.googleapis.com/locations/global/workforcePools/<YOUR_WIF_POOL_ID>/group/<YOUR_ENTRA_GROUP_OBJECT_ID>"`

### 5. Verify Live in Your Browser
1. Open the `Service URL` printed by `gcloud run deploy` in Chrome or Edge and sign in with an account covered by `<ADMIN_MEMBER>`.
2. Confirm `<YOUR_PROJECT_ID>` loads live telemetry across all 7 tabs, including the **Org Pooled WTU Quota & Floating 7-Day Reset Clock** in **Usage & Spend** and **Tokenomics**.
3. Health endpoint note: Google Frontend reserves `/healthz` on `.run.app` URLs, so external browser/HTTP checks should call `/api/health` while container probes use `/healthz`.

## Optional: Enable 1-Click "Unblock & Reset" for Spend-Cap v2

By default, `POST /api/spend-caps/unblock` is **disabled (fail-closed `HTTP 403`)** and the UI shows `Read-Only Mode`. To opt in after deploying the Spend-Cap v2 service (`agy-spend-cap`):

1. Configure `ADMIN_EMAILS` on the `agy-spend-cap` service (matching the same IT Admin emails) and keep `agy-spend-cap` private (`--no-allow-unauthenticated`).
2. Grant `admin-dashboards-ro` **only** `roles/run.invoker` on the `agy-spend-cap` service (still zero write IAM roles on the project!):
   ```bash
   gcloud run services add-iam-policy-binding agy-spend-cap \
     --region="<YOUR_REGION>" \
     --project="<YOUR_PROJECT_ID>" \
     --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
     --role="roles/run.invoker" \
     --quiet
   ```
   > **Note on caller identity headers:** When `agy-spend-cap` runs as a private Cloud Run service authenticated via Cloud Run IAM (`--no-allow-unauthenticated`, default in the Spend-Cap playbook), Cloud Run validates the OIDC identity token minted for `admin-dashboards-ro` and forwards the verified IAP admin email (`X-Goog-Authenticated-User-Email`) and `X-Requested-With: agy-finops` header to `POST /admin/unblock`. If `agy-spend-cap` is itself fronted by IAP, IAP replaces `X-Goog-Authenticated-User-Email` with the calling service account identity, so in that topology call `agy-spend-cap` directly behind IAP or add the dedicated caller identity accordingly.
3. Update `admin-dashboards` with both required opt-in environment variables:
   ```bash
   gcloud run services update admin-dashboards \
     --region="<YOUR_REGION>" \
     --project="<YOUR_PROJECT_ID>" \
     --update-env-vars="SPEND_CAP_SERVICE_URL=https://<YOUR_SPEND_CAP_RUN_APP_HOST>,ADMIN_EMAILS=<ADMIN_EMAIL_1>,<ADMIN_EMAIL_2>" \
     --quiet
   ```

## Rollback & Full Teardown (Reverse Order)

To disable opt-in 1-click Unblock and return strictly to Read-Only Mode:
```bash
gcloud run services update admin-dashboards \
  --region="<YOUR_REGION>" \
  --project="<YOUR_PROJECT_ID>" \
  --remove-env-vars="SPEND_CAP_SERVICE_URL,ADMIN_EMAILS" \
  --quiet
```

To tear down the entire dashboard service and read-only service account:
```bash
gcloud run services delete admin-dashboards \
  --region="<YOUR_REGION>" \
  --project="<YOUR_PROJECT_ID>" \
  --quiet

gcloud projects remove-iam-policy-binding "<YOUR_PROJECT_ID>" \
  --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/viewer" \
  --quiet

gcloud projects remove-iam-policy-binding "<YOUR_PROJECT_ID>" \
  --member="serviceAccount:admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/serviceusage.serviceUsageConsumer" \
  --quiet

gcloud iam service-accounts delete "admin-dashboards-ro@<YOUR_PROJECT_ID>.iam.gserviceaccount.com" \
  --project="<YOUR_PROJECT_ID>" \
  --quiet
```
