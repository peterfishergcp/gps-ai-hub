---
name: admin-adoption-dashboard
description: Collects read-only project metrics (Provisioned -> Active -> MAU activation funnel, Developer Tools metrics HAU/DAU/WAU/MAU + token cache hit rate + tool calls, Usage & Spend pooled quotas, Managed Users, Data Stores, IAM hygiene, and _AllSpans model usage) for direct import into WV Admin Center Dashboards or standalone zero-clipping HTML export via render_adoption_dashboard.mjs. Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-WV-ADMIN`

## Step 1: Collect Metrics (1-Click Live GCP REST, Direct Snapshot Write, or Standalone HTML)
1. **1-Click Keyless Live Dashboards (`WV Admin Center -> Dashboards -> Refresh Live (GCP REST)`):** Calls `POST /api/dashboards/live` to query read-only GCP REST APIs (`Discovery Engine` licenseConfigs/userLicenses/engines/dataStores, `Cloud Run v2`, `projects:getIamPolicy`, `Cloud Billing`, and auto-discovered `BigQuery _AllSpans` with `maximumBytesBilled=1073741824`) using your local `gcloud auth print-access-token` / ADC session in ~2 seconds and auto-saves `~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json` with zero JSON copy-paste.
2. **Agent Deep Audit (Direct Snapshot Persistence):** When running `/admin-adoption-dashboard` for additional deep telemetry (Org Policies, SA JSON keys, Cloud Billing Export, or historical cohorts), query strictly read-only (`gcloud`, parameterized `bq query` with `--maximum_bytes_billed=1073741824`) and **write the verified JSON snapshot directly to `~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json`** (validate the GCP project ID first and refuse symlinks) so **WV Admin Center -> Dashboards** loads it automatically without manual paste (`Import JSON` remains available as an offline fallback).
3. **Optional Standalone HTML Export:** Render deterministically via the bundled zero-clipping script:
   ```bash
   node ~/.gemini/config/plugins/wv-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs \
     --out ~/.gemini/antigravity/plugin_data/wv-admin/dashboards/adoption_dashboard.html \
     --data <OPTIONAL_METRICS_JSON_PATH>
   ```

## Step 2: Mandatory Zero-Clipping Visual & Security Rules
- Never place centered/white text inside narrow proportional funnel bars — always render full-width horizontal tracks with labels, counts, and `%` badges cleanly outside the fill bar.
- Auto-flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**.
- Construct all DOM nodes via `document.createElement` and `textContent`; reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).

## Rollback Procedure
Read-only generator - delete local snapshot JSON or HTML files under `~/.gemini/antigravity/plugin_data/wv-admin/` at any time with zero impact on Google Cloud resources.
