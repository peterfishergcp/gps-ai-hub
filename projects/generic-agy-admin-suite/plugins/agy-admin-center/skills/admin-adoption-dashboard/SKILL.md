---
name: admin-adoption-dashboard
description: Collects read-only project metrics (Provisioned -> Active -> MAU activation funnel, Discovery Engine userLicenses/dataStores, Developer Tools _AllSpans telemetry, Usage & Spend, Managed Users, Cloud Run IAP + IAM primitive role hygiene) via 1-click keyless GCP REST or directly writes snapshot JSON to ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json (zero copy-paste). Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-AGY-ADMIN`

## Step 1: Collect Metrics (1-Click Live GCP REST or Direct Snapshot Write)
1. **Recommended (1-Click Zero-Copy-Paste):** Click **`Refresh Live (GCP REST)`** in **`AGY Admin Center -> Dashboards`** to pull read-only Discovery Engine (`licenseConfigs`, `userLicenses`, `engines`, `dataStores`), Cloud Run v2, IAM policy primitive role counts, Cloud Billing, and auto-discovered BigQuery `_AllSpans` telemetry via keyless workstation `gcloud` / ADC auth — auto-saved to `~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json`.
2. **Agent-Driven Direct Snapshot Write (Deep Audit):** Gather strictly read-only metrics (`gcloud run services list --limit=50`, `gcloud projects get-iam-policy`, Discovery Engine REST APIs, optional parameterized read-only BigQuery SQL with `maximumBytesBilled=1073741824` cap) and write the validated JSON snapshot **directly** to:
   `~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json`
   so `AGY Admin Center -> Dashboards` and `Security` load it immediately on refresh without manual JSON copy-paste (`Import JSON` remains available as an offline fallback).
3. **Optional Standalone HTML Export:** Render deterministically via the bundled zero-clipping script:
   ```bash
   node ~/.gemini/config/plugins/agy-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs \
     --out ~/.gemini/antigravity/plugin_data/agy-admin/dashboards/adoption_dashboard.html \
     --data ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<projectId>.json
   ```

## Step 2: Mandatory Zero-Clipping Visual & Security Rules
- Never place centered/white text inside narrow proportional funnel bars — always render full-width horizontal tracks with labels, counts, and `%` badges cleanly outside the fill bar.
- Auto-flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**.
- Construct all DOM nodes via `document.createElement` and `textContent`; reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).

## Rollback Procedure
Read-only generator - delete local snapshot JSON or HTML files under `~/.gemini/antigravity/plugin_data/agy-admin/` at any time with zero impact on Google Cloud resources.
