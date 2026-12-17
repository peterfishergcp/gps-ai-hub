---
name: admin-adoption-dashboard
description: Collects read-only project metrics (Provisioned -> Active -> MAU activation funnel, Developer Tools metrics HAU/DAU/WAU/MAU + token cache hit rate + tool calls, Usage & Spend pooled quotas, Managed Users, Data Stores, IAM hygiene, and _AllSpans model usage) for direct import into WV Admin Center Dashboards or standalone zero-clipping HTML export via render_adoption_dashboard.mjs. Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-WV-ADMIN`

## Step 1: Collect Metrics (1-Click Live GCP REST, Cloud Run + IAP Web App, or Standalone HTML)
1. **1-Click Keyless Live Dashboards (`WV Admin Center -> Dashboards -> Refresh Live (GCP REST)`):** Calls `POST /api/dashboards/live` to query read-only GCP REST APIs (`Discovery Engine` licenseConfigs/userLicenses/engines/dataStores, `Cloud Run v2`, `projects:getIamPolicy`, `Cloud Billing`, and auto-discovered `BigQuery _AllSpans` with `maximumBytesBilled=1073741824`) in ~2 seconds and auto-saves `~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json` with zero JSON copy-paste.
   - **Authentication options:** (a) local `gcloud` CLI (Windows `%USERPROFILE%\g\google-cloud-sdk\bin\gcloud.cmd` & `%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd` hardened with `shell: false`), or (b) local ADC (`application_default_credentials.json`). For locked-down Windows laptops where IT does not want `gcloud` installed locally, the zero-workstation-setup option is deploying the read-only Admin Dashboards web app on **Cloud Run + IAP** (single corporate browser URL, zero local `gcloud`/Python/OAuth setup).
   - **Corporate TLS Proxy & Root CAs:** Sidecar HTTPS calls automatically trust PEM roots from `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `~/.gemini/config/.corp-ca.pem`, and `C:\ProgramData\Google\corp-ca.pem` (rejecting symlinks & oversized files) merged with `tls.rootCertificates`, and tunnel cleanly through `HTTPS_PROXY` (respecting `NO_PROXY`) without restarting Antigravity.
   - **Required Read-Only IAM Roles:** Grant **`roles/viewer`** + **`roles/serviceusage.serviceUsageConsumer`** (quota project attribution header). Note that **`roles/discoveryengine.viewer`** alone omits seat-license list permissions (`discoveryengine.licenseConfigs.list` / `discoveryengine.userLicenses.list`), so `roles/viewer` (or an explicit license list role) plus `roles/serviceusage.serviceUsageConsumer` is required for live Provisioned/Active/MAU seat telemetry.
2. **Agent Deep Audit (Direct Snapshot Persistence):** When running `/admin-adoption-dashboard` for additional deep telemetry (Org Policies, SA JSON keys, Cloud Billing Export, or historical cohorts), query strictly read-only (`gcloud`, parameterized `bq query` with `--maximum_bytes_billed=1073741824`) and **write the verified JSON snapshot directly to `~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json`** (validate the GCP project ID first and refuse symlinks) so **WV Admin Center -> Dashboards** loads it automatically without manual paste (`Import JSON` remains available as an offline fallback).
3. **Optional Standalone HTML Export:** Render deterministically via the bundled zero-clipping script:
   ```bash
   node ~/.gemini/config/plugins/wv-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs \
     --out ~/.gemini/antigravity/plugin_data/wv-admin/dashboards/adoption_dashboard.html \
     --data <OPTIONAL_METRICS_JSON_PATH>
   ```

## Step 2: New-Customer / WV Metadata-Only Token Logging & Spend Caps Setup (Dry-Run First)
When onboarding a new agency or customer project so **WV Admin Center -> Tokenomics** populates live per-user token, WTU, cache-hit, and Spend Cap telemetry cleanly:
1. **Enable Metadata-Only Logging (Console):** Open **Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings -> Metadata logging -> Enabled** (Metadata-only logging: no prompts, code or responses; includes each user's email; keep *Prompts & responses logging* **OFF** unless formally approved for eDiscovery).
2. **Route `businessaicode.googleapis.com/inference_response` to BigQuery:** Choose either:
   - **Option A (`_Default` bucket Observability Analytics upgrade + link):** `gcloud logging buckets update _Default --location=global --enable-analytics --project=<YOUR_PROJECT_ID>` + `gcloud logging links create default_logs_link --bucket=_Default --location=global --project=<YOUR_PROJECT_ID>` (or query `_AllLogs` directly).
   - **Option B (`>30d` dedicated FinOps dataset + partitioned sink):** `bq --project_id=<YOUR_PROJECT_ID> mk --dataset ai_token_analytics` + `gcloud logging sinks create ai-token-usage-bq-sink bigquery.googleapis.com/projects/<YOUR_PROJECT_ID>/datasets/ai_token_analytics --log-filter='logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"' --use-partitioned-tables --project=<YOUR_PROJECT_ID>`.
3. **Link Cloud Trace `_AllSpans`:** Print dry-run `gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID>` (+ rollback) before mutating so multi-model Gemini Enterprise token totals surface alongside Antigravity BAIC models.
4. **Configure Project Monthly Spend Cap (and Reseller Per-User Option):** Print dry-run enable `billingbudgets.googleapis.com`, configure **Gemini Enterprise -> Usage & spend -> Usage -> Project monthly spend limit** (Vertex AI `services/C7E2-9256-1C43` / `aiplatform.googleapis.com` + optional Cloud Run `services/152E-C115-5142` / `run.googleapis.com`) and **Single-User Quota Multiplier (`1x–10x`)**; note that reseller or channel-billed projects cannot use Cloud Billing per-user spend caps. For reseller or channel-billed projects that need per-user caps, offer `/admin-user-spend-caps` — a **server-side cap, applied within minutes**, using a log sink -> Pub/Sub -> Cloud Run -> Firestore -> Cloud Identity group -> IAM deny policy (**stores the user's email and usage totals; never prompts, code or responses**; start in `monitor` mode).
5. **Counting Rule:** NEVER add `cachedContentTokenCount` onto `promptTokenCount` (`cachedContentTokenCount` is a subset of `promptTokenCount`; `totalTokenCount` is authoritative).

## Step 3: Mandatory Zero-Clipping Visual & Security Rules
- Never place centered/white text inside narrow proportional funnel bars — always render full-width horizontal tracks with labels, counts, and `%` badges cleanly outside the fill bar.
- Auto-flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**; clearly label `freeTrial: true` seats so they never inflate paid dollar pools.
- Construct all DOM nodes via `document.createElement` and `textContent`; reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).

## Rollback Procedure
Read-only generator - delete local snapshot JSON or HTML files under `~/.gemini/antigravity/plugin_data/wv-admin/` at any time with zero impact on Google Cloud resources.
