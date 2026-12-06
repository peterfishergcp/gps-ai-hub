---
name: admin-model-lifecycle
description: Guides Gemini Enterprise admins through safe model deprecation and Feature Management model-disable workflows - running read-only Cloud Trace Log Analytics (_AllSpans) SQL to identify active agents pinned to a target model before disabling it, documenting Auto vs. pinned behavior (including workflow node caveats), and staging a zero-outage owner migration plan. Trigger on /admin-model-lifecycle, "check agents before disabling model", "model deprecation impact report", "which agents use this Gemini model", or "safe model retirement checklist". Don't use for disabling models in production without first checking active agent impact.
---

# Admin Model Lifecycle & Pre-Disable Impact Playbook

**Category:** Configurations & Governance | **Risk Level:** Read-Only Analysis + Staged Change Control | **Origin:** `PF-AGY-ADMIN`

In Gemini Enterprise, **disabling a model in Feature Management does not auto-migrate pinned agents**. Always run `_AllSpans` telemetry before toggling a model off.

## Step 1: Confirm Target Project & Model ID
Confirm `<YOUR_PROJECT_ID>`, `<TARGET_MODEL_ID>`, and `<REPLACEMENT_MODEL_ID>` (e.g., `gemini-3.8-flash` or `Auto`).

## Step 2: Run Read-Only Active-Agent Impact Query (Cloud Trace Log Analytics)
```sql
SELECT
  COALESCE(
    JSON_VALUE(resource.attributes, '$."cloud.resource.id"'),
    JSON_VALUE(resource.attributes, '$."cloud.resource_id"')
  ) AS agent_resource,
  JSON_VALUE(attributes, '$."gen_ai.request.model"') AS model_id,
  COUNT(*) AS generate_content_calls,
  MAX(start_time) AS last_seen_utc
FROM `<YOUR_PROJECT_ID>.global._Trace._AllSpans`
WHERE JSON_VALUE(attributes, '$."gen_ai.operation.name"') = 'generate_content'
  AND JSON_VALUE(attributes, '$."gen_ai.request.model"') IS NOT NULL
GROUP BY 1, 2
ORDER BY generate_content_calls DESC;
```

## Step 3: Safe 4-Phase Model Retirement Checklist (Stop-and-Confirm Before Disabling)
1. Standardize new agents on `Auto`, and validate scheduled workflow nodes separately before disabling baseline defaults.
2. Give impacted agent owners a 14-30 day migration window.
3. Open a Google Cloud Support case ahead of retirement for large pinned fleets.
4. Toggle off only after explicit Admin confirmation + 7 days of zero calls, and log in `admin_audit_log.md`.

## Rollback Procedure
Re-enable `<TARGET_MODEL_ID>` in **Gemini Enterprise -> Configurations -> Feature Management** to restore failing agents immediately.
