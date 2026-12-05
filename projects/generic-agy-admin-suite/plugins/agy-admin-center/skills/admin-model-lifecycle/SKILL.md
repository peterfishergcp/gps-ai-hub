---
name: admin-model-lifecycle
description: Guides Gemini Enterprise admins through safe model deprecation and Feature Management model-disable workflows - running read-only Cloud Trace Log Analytics (_AllSpans) SQL to identify active agents pinned to a target model before disabling it, documenting Auto vs. pinned behavior (including workflow node caveats), and staging a zero-outage owner migration plan. Trigger on /admin-model-lifecycle, "check agents before disabling model", "model deprecation impact report", "which agents use this Gemini model", or "safe model retirement checklist". Don't use for disabling models in production without first checking active agent impact.
---

# Admin Model Lifecycle & Pre-Disable Impact Playbook

**Category:** Configurations & Governance | **Risk Level:** Read-Only Analysis + Staged Change Control | **Origin:** `PF-AGY-ADMIN`

## Why This Playbook Exists
In Gemini Enterprise, **disabling a model in Feature Management does not show a pre-disable warning or auto-migrate pinned agents**. Any no-code, low-code, or workflow agent explicitly pinned to an admin-disabled or retired model fails at runtime (`MODEL_NOT_ENABLED` or runtime error) until its owner selects an enabled model.

## Step 1: Confirm Target Project & Model ID
Ask the admin for:
1. `<YOUR_PROJECT_ID>` - GCP project hosting Gemini Enterprise.
2. `<TARGET_MODEL_ID>` - Model planned for deprecation or disablement (e.g., `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-3.1-pro-preview`).
3. `<REPLACEMENT_MODEL_ID>` - Recommended replacement (e.g., `gemini-3.8-flash` or **`Auto`**).

## Step 2: Run Read-Only Active-Agent Impact Query (Cloud Trace Log Analytics)
Run this read-only SQL query in **Cloud Logging -> Log Analytics** (or `bq query --use_legacy_sql=false` if linked to BigQuery with `maximumBytesBilled` set) to inventory every **recently active** agent calling `<TARGET_MODEL_ID>`:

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

> **Important Limitation:** `_AllSpans` detects **active / recently executed** agents within your trace retention window - it will not see dormant agents that have not run recently. Always combine this query with an owner announcement window before toggling a model off.

## Step 3: Safe 4-Phase Model Retirement Checklist (Stop-and-Confirm Before Disabling)
1. **Verify `Auto` & Workflow Defaults:**
   - Standardize builders on **`Auto`** rather than static preview/versioned model IDs for new low-code and chat agents.
   - **Workflow Caveat:** Double-check scheduled/automated workflow agents separately - workflow nodes using default routing can still break if the underlying default model is disabled. Keep baseline models enabled until scheduled workflows are validated.
2. **Notify Agent Owners (14 - 30 Day Window):** Share the list of impacted `agent_resource` IDs from Step 2 and provide a 3-step self-service instruction to switch the agent model to `<REPLACEMENT_MODEL_ID>` or `Auto` and test 1 run.
3. **Large-Fleet / Mandatory Retirement Path:** If hundreds of pinned agents exist (or scheduled workflows cannot be edited manually), open a **Google Cloud Support case** ahead of the retirement date to request impact validation and coordinated migration options.
4. **Staged Toggle & Post-Toggle Watch:** Only toggle off `<TARGET_MODEL_ID>` in **Gemini Enterprise -> Configurations -> Feature Management** after explicit admin confirmation and zero active calls in the trailing 7 days. Monitor error logs for `MODEL_NOT_ENABLED` for 48 hours.
5. Record the pre-check results and toggle timestamp in `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
If any production agent or scheduled workflow fails with `MODEL_NOT_ENABLED` after toggling off `<TARGET_MODEL_ID>`, immediately re-enable `<TARGET_MODEL_ID>` in **Gemini Enterprise -> Configurations -> Feature Management** (restores runtime calls without recreating agents or breaking schedules).
