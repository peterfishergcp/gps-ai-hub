---
name: admin-adoption-dashboard
description: Collects read-only project metrics (Provisioned -> Active -> MAU activation funnel, Developer Tools metrics HAU/DAU/WAU/MAU + token cache hit rate + tool calls, Usage & Spend pooled quotas, Managed Users, Data Stores, IAM hygiene, and _AllSpans model usage) for direct import into AGY Admin Center Dashboards or standalone zero-clipping HTML export via render_adoption_dashboard.mjs. Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-AGY-ADMIN`

## Step 1: Collect Metrics (Embedded Admin Center JSON or Standalone HTML)
1. **Direct Embedded View (`AGY Admin Center -> Dashboards`):** Gather strictly read-only metrics (`gcloud run services list --limit=50`, `gcloud projects get-iam-policy`, optional parameterized read-only BigQuery SQL with `maximumBytesBilled` cap) and output a clean JSON snapshot the admin can paste into **`AGY Admin Center -> Dashboards -> Import JSON`** to populate all 5 sub-tabs (`Adoption & Rollout`, `Developer Tools & Metrics`, `Usage & Spend`, `Managed Users`, `Data Stores`), `Security`, and `Tokenomics`.
2. **Optional Standalone HTML Export:** Render deterministically via the bundled zero-clipping script:
   ```bash
   node ~/.gemini/config/plugins/agy-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs \
     --out ~/.gemini/antigravity/plugin_data/agy-admin/dashboards/adoption_dashboard.html \
     --data <OPTIONAL_METRICS_JSON_PATH>
   ```

## Step 2: Mandatory Zero-Clipping Visual & Security Rules
- Never place centered/white text inside narrow proportional funnel bars — always render full-width horizontal tracks with labels, counts, and `%` badges cleanly outside the fill bar.
- Auto-flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**.
- Construct all DOM nodes via `document.createElement` and `textContent`; reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).

## Rollback Procedure
Read-only generator - delete local snapshot JSON or HTML files under `~/.gemini/antigravity/plugin_data/agy-admin/` at any time with zero impact on Google Cloud resources.
