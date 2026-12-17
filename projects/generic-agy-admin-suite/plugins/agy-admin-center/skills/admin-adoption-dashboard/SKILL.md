---
name: admin-adoption-dashboard
description: Collects read-only project metrics (Provisioned -> Active -> MAU activation funnel, Discovery Engine userLicenses/dataStores, Developer Tools _AllSpans telemetry, Usage & Spend, Managed Users, Cloud Run IAP + IAM primitive role hygiene) via 1-click keyless GCP REST or directly writes snapshot JSON to ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json (zero copy-paste). Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-AGY-ADMIN`

## Step 1: Collect Metrics (1-Click Live GCP REST or Direct Snapshot Write)
1. **Recommended (1-Click Zero-Copy-Paste):** Click **`Refresh Live (GCP REST)`** in **`AGY Admin Center -> Dashboards`** or **`Tokenomics`** to pull read-only:
   - Discovery Engine (`licenseConfigs` with strict `freeTrial` Paid vs Trial separation, `userLicenses`, `engines`, `dataStores` + SDP),
   - Cloud Run v2 & Resource Manager (`v1:getIamPolicy` primitive role counts + `v3` projectNumber),
   - Cloud Billing (`billingInfo` + read-only `billingbudgets.googleapis.com/v1/<billingAccount>/budgets` Spend Caps on Vertex AI `services/C7E2-9256-1C43` and Cloud Run `services/152E-C115-5142`),
   - Auto-discovered BigQuery `_AllSpans` (span volumes + multi-model `gen_ai.request.model` input/output token totals),
   - Auto-discovered per-user Antigravity / BAIC Tokenomics across: (a) any `businessaicode_googleapis_com_inference_response` BigQuery table, (b) Log Analytics `_AllLogs`, or (c) Cloud Logging `entries:list` fallback probe.
   Results are auto-saved to `~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json`.
2. **Official Token Counting Rule:** NEVER add `cachedContentTokenCount` onto `promptTokenCount` — `cachedContentTokenCount` is already a subset of `promptTokenCount`, and `totalTokenCount` is authoritative. Never multiply `freeTrial: true` license seats by list PUPM USD.
3. **Agent-Driven Direct Snapshot Write (Deep Audit):** Gather strictly read-only metrics and write the validated JSON snapshot directly to `~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json` (`Import JSON` remains available as an offline fallback).
4. **Optional Standalone HTML Export:** Render deterministically via the bundled zero-clipping script:
   ```bash
   node ~/.gemini/config/plugins/agy-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs \
     --out ~/.gemini/antigravity/plugin_data/agy-admin/dashboards/adoption_dashboard.html \
     --data ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json
   ```

## Step 2: New-Customer Metadata-Only Logging (No Prompts, Code or Responses; Includes Each User's Email) & Spend Caps Setup (Dry-Run First)
Always inspect read-only first, print exact commands + rollback commands, and pause for explicit admin approval before running mutating commands:
1. **Verify Read-Only IAM & Workstation Connectivity:**
   - Grant **`roles/viewer` + `roles/serviceusage.serviceUsageConsumer`** (`serviceUsageConsumer` is required for `x-goog-user-project` REST quota billing and is **not** included in `roles/viewer`), plus `roles/bigquery.jobUser` and `roles/logging.viewer`.
   - Note that **`roles/discoveryengine.viewer` / `agentspaceViewer` omit `discoveryengine.licenseConfigs.list` and `discoveryengine.userStores.listUserLicenses`** — grant `roles/discoveryengine.admin` or a custom read-only role with those two permissions for full seat/license telemetry.
   - Behind corporate TLS proxies, AGY Admin Center automatically loads PEM Root CA bundles from `~/.gemini/config/.corp-ca.pem`, `C:\ProgramData\Google\corp-ca.pem`, `NODE_EXTRA_CA_CERTS`, and `SSL_CERT_FILE` (plus `HTTPS_PROXY` CONNECT tunneling) and resolves Windows `gcloud.cmd` safely.
   - **Locked-down Windows laptops (no local `gcloud`):** Deploy the read-only Admin Dashboards web app on **Cloud Run + IAP** so admins access a single corporate browser URL via SSO with zero local `gcloud`, Python, or OAuth setup.
2. **Enable Metadata-Only Logging (no prompts, code or responses; includes each user's email):** Open **Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings** and set **Metadata logging -> Enabled**. Keep **Prompts & responses logging OFF** unless formally approved for eDiscovery.
3. **Route `businessaicode.googleapis.com/inference_response` to BigQuery:**
   - **Option A (`_Default` bucket Observability Log Analytics upgrade + link):**
     ```bash
     gcloud logging buckets update _Default --location=global --enable-analytics --project=<YOUR_PROJECT_ID>
     gcloud logging links create default_logs_link --bucket=_Default --location=global --project=<YOUR_PROJECT_ID>
     ```
   - **Option B (>30d dedicated FinOps dataset + sink + writerIdentity `roles/bigquery.dataEditor`):**
     ```bash
     bq mk --dataset <YOUR_PROJECT_ID>:ai_token_analytics
     gcloud logging sinks create ai-token-usage-bq-sink \
       bigquery.googleapis.com/projects/<YOUR_PROJECT_ID>/datasets/ai_token_analytics \
       --log-filter='logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"' \
       --use-partitioned-tables \
       --project=<YOUR_PROJECT_ID>
     ```
4. **Link Cloud Trace `_AllSpans` to BigQuery:**
   ```bash
   gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID>
   ```
5. **Configure Project Monthly Spend Caps & Single-User Quota Limit (with Reseller Option):**
   - Dry-run enable `billingbudgets.googleapis.com` (`gcloud services enable billingbudgets.googleapis.com --project=<YOUR_PROJECT_ID>`).
   - In Console **Gemini Enterprise -> Usage & spend -> Usage**, set **Project monthly spend limit** for Vertex AI (`aiplatform.googleapis.com` / `services/C7E2-9256-1C43`) + optional Cloud Run (`run.googleapis.com` / `services/152E-C115-5142`) and configure the **Single-User Quota Multiplier (`1x-10x`)**.
   - **Reseller or channel-billed projects:** When Cloud Billing per-user spend caps are not available (or Budgets API returns permission denied), offer `/admin-user-spend-caps` to deploy the bundled server-side per-user spend cap (applied within minutes via usage log sink -> Pub/Sub -> Cloud Run -> Firestore -> Cloud Identity group + IAM deny policy; stores the user's email and usage totals; never prompts, code or responses).

## Step 3: Mandatory Zero-Clipping Visual & Security Rules
- Never place centered/white text inside narrow proportional funnel bars — always render full-width horizontal tracks with labels, counts, and `%` badges cleanly outside the fill bar.
- Auto-flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**.
- Construct all DOM nodes via `document.createElement` and `textContent`; reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).

## Rollback Procedure
Read-only generator - delete local snapshot JSON or HTML files under `~/.gemini/antigravity/plugin_data/agy-admin/` at any time with zero impact on Google Cloud resources.
