---
name: admin-adoption-dashboard
description: Builds a 100% serverless, zero-clipping project-wide Admin Adoption, IAM Hygiene & Model Usage Dashboard (Provisioned -> Active -> MAU activation funnel, Cloud Run + IAP inventory, IAM drift score, and _AllSpans model usage) rendered via the bundled deterministic render_adoption_dashboard.mjs script with 1-click standalone Chrome/Edge HTML export and optional read-only gcloud/BigQuery live refresh. Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-AGY-ADMIN`

## Step 1: Collect Metrics (Offline Snapshot or Live Read-Only Refresh)
1. **Day-0 Snapshot / CSV Mode (Zero Cloud Setup Required):** Accepts pasted CSV/JSON exports (seat provisioning/activation counts, Cloud Run service list, IAM audit summary, `_AllSpans` model counts) or uses the bundled labeled sample snapshot so admins can inspect the layout immediately.
2. **Optional Live Read-Only Refresh:** When authenticated with `gcloud`, gather live metrics using strictly read-only commands (`gcloud run services list --limit=50`, `gcloud projects get-iam-policy`, `gcloud services list --enabled --limit=50`) and optional read-only BigQuery SQL (`SELECT` / `WITH ... SELECT` only, parameterized `@param`, `maximumBytesBilled` cap set).

## Step 2: Render Deterministically With `render_adoption_dashboard.mjs` (Mandatory)
**ALWAYS generate the HTML dashboard using the bundled zero-clipping renderer** instead of hand-coding funnel SVGs from scratch:

```bash
node ~/.gemini/config/plugins/agy-admin-center/skills/admin-adoption-dashboard/scripts/render_adoption_dashboard.mjs   --out ~/.gemini/antigravity/plugin_data/agy-admin/dashboards/adoption_dashboard.html   --data <OPTIONAL_METRICS_JSON_PATH>
```

Then write a copy of the generated self-contained HTML file to the Conversation Artifact Directory as `<slug>_dashboard_preview.html` (`ArtifactMetadata: { UserFacing: true }`) so it renders visually inside Antigravity's Side Pane with zero local web server required.

## Step 3: Mandatory Zero-Clipping Visual & Security Rules (Even When Customizing)
1. **NEVER place centered or white text inside proportional funnel bars or narrow SVG `<rect>` widths:** Any funnel stage below ~45% overflows onto the light card background and clips or turns unreadable. ALWAYS render Activation Funnel stages as **full-width horizontal track rows** with high-contrast stage labels, exact counts, and step conversion badges (`% of Prov.` and `% of Active`) positioned **outside / above the fill bar**.
2. **Zero Fixed Tall SVG ViewBoxes:** Use natural `height: auto` flexbox/grid rows so cards wrap tightly with zero wasted whitespace below the funnel.
3. **Activation Blocker Callout:** Automatically flag any cohort with `>1,000` provisioned seats and `<10%` active seats as an **Activation Blocker**.
4. **Zero Unsafe DOM Sinks & Read-Only SQL:** Construct all dynamic nodes via `document.createElement` and `textContent` - never use unsafe HTML string injection. Reject any write SQL (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).
5. **Matching Antigravity My Hub Color Schema & Provenance Footer:** Match light/dark tokens (`#ffffff` / `#f6f9fd` / `#c2e7ff` light and `#131314` / `#1b1c1f` / `#a8c7fa` dark) and include `Created by Peter Fisher · github.com/peterfishergcp/gps-ai-hub` | `PF-AGY-ADMIN · v1.1.1`.

## Rollback Procedure
Read-only generator - remove any generated dashboard HTML file inside `~/.gemini/antigravity/plugin_data/agy-admin/dashboards/` at any time with zero impact on Google Cloud resources.
