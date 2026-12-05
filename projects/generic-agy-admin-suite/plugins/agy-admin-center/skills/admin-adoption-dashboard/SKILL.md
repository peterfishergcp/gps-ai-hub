---
name: admin-adoption-dashboard
description: Builds a 100% serverless, project-wide Admin Adoption, IAM Hygiene & Model Usage Dashboard (Provisioned -> Active -> MAU activation funnel, Cloud Run + IAP inventory, IAM drift score, and _AllSpans model usage) rendered inside AGY Admin Center with 1-click standalone Chrome/Edge HTML export and optional read-only gcloud/BigQuery live refresh. Trigger on /admin-adoption-dashboard, "build project adoption dashboard", "show admin health dashboard", "track seat activation funnel", or "generate executive IT admin dashboard". Don't use for modifying GCP resources or running write SQL queries.
---

# Admin Project-Wide Adoption & Operations Dashboard

**Category:** Project-Wide Analytics & Dashboards | **Risk Level:** Read-Only | **Origin:** `PF-AGY-ADMIN`

## Step 1: Select Data Mode (Works Immediately Offline or Live)
1. **Day-0 Snapshot / CSV Mode (Zero Cloud Setup Required):** Accepts pasted CSV/JSON exports (seat provisioning/activation counts, Cloud Run service list, IAM audit summary, `_AllSpans` model counts) or starts with a labeled sample snapshot so admins can inspect the layout immediately.
2. **Optional Live Read-Only Refresh:** When authenticated with `gcloud`, populates live metrics using strictly read-only commands (`gcloud run services list --limit=50`, `gcloud projects get-iam-policy`, `gcloud services list --enabled --limit=50`) and optional read-only BigQuery SQL (`SELECT` / `WITH ... SELECT` only, parameterized `@param`, `maximumBytesBilled` cap set).

## Step 2: Mandatory Dashboard Sections & KPIs
Generate a self-contained single-file HTML dashboard saved to `~/.gemini/antigravity/plugin_data/agy-admin/dashboards/<slug>_dashboard.html` (and write a `UserFacing: true` preview artifact in the conversation artifact directory) containing:
1. **Activation Funnel KPIs:** Provisioned Seats -> Assigned/Active Seats (`%`) -> Monthly Active Users (`MAU / Provisioned %` AND `MAU / Active %` retention stickiness). Highlight any cohort with `>1,000` provisioned seats and `<10%` active as an **Activation Blocker**.
2. **IAM & Cloud Run Posture Cards:** Primitive Role Count (`roles/owner`/`editor` target = `0`), IAP Coverage (`IAP-protected / Total Cloud Run`), Runtime SA Compliance (`Dedicated SA / Total`), and SA User-Managed Keys (`target = 0`).
3. **Model & Agent Utilization (`_AllSpans`):** Top models by call volume and count of active agents pinned to models approaching deprecation.
4. **Spend & Quota Watchlist:** Monthly budget pacing, BigQuery `maximumBytesBilled` guardrail status, and pooled `$` quota utilization notes.
5. **Provenance Footer:** `Created by Peter Fisher · github.com/peterfishergcp/gps-ai-hub` | `PF-AGY-ADMIN · v1.0.0`.

## Step 3: Strict Frontend & SQL Guardrails
- **Zero unsafe DOM sinks:** Construct all dynamic tables and SVG charts via `document.createElement`, `document.createElementNS`, and `textContent` - NEVER use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `document.write`.
- **Zero local web server ports:** Renders via `srcdoc` inside `AGY Admin Center` and opens directly as a standalone `.html` file in Chrome/Edge with built-in **Download HTML** and **Print / Save PDF** buttons.
- **Read-only SQL only:** Reject any `DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, or `TRUNCATE` statement.

## Rollback Procedure
Read-only generator - remove any generated dashboard HTML file inside `~/.gemini/antigravity/plugin_data/agy-admin/dashboards/` at any time with zero impact on Google Cloud resources.
