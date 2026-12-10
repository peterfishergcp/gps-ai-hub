---
name: admin-user-spend-caps
description: Configures a server-side per-user spend cap, applied within minutes, for Google Antigravity on reseller-billed GCP projects where Cloud Billing per-user spend caps are not available (usage log sink -> Pub/Sub -> Cloud Run -> Firestore agy-spend-caps -> Cloud Identity group -> IAM deny policy). Stores the user's email and usage totals; never prompts, code or responses. Trigger on /admin-user-spend-caps, "set up per-user spend caps", or "reseller billing user caps". Don't use when Cloud Billing project budgets + native Usage & spend quotas already meet agency requirements without reseller limitations.
---

# Admin Server-Side Per-User Spend Caps (Reseller Billing Option)

**Category:** Configurations & Governance | **Risk Level:** Mutating (Dry-Run + Explicit Admin Confirmation Required) | **Origin:** `PF-AGY-ADMIN`

Deploys a **server-side cap, applied within minutes**, for projects billed through a reseller or channel partner where native Cloud Billing per-user spend caps are unavailable. Stores the user's email and usage totals; never prompts, code or responses. Gemini Enterprise web chat continues working when a user is capped; only Antigravity model calls (`businessaicode.googleapis.com/locations.generateContent`) are denied via IAM deny policy.

## Bundled Deploy Files (Read Before Generating Commands)
Always read the bundled deploy guide for the exact `gcloud` commands, settings table, optional zero-retention Cloud Logging exclusion, single-user override/unblock commands, and reverse-order removal commands instead of inventing flags:
- **Deploy Guide:** `assets/spend-cap/README.md` (installed: `~/.gemini/config/plugins/agy-admin-center/skills/admin-user-spend-caps/assets/spend-cap/README.md`)
- **Cloud Run Service (zero npm dependencies):** `assets/spend-cap/service/` (`server.mjs`, `package.json`, `gcloudignore.txt`, `test/server.test.mjs`)
- **IAM Deny Policy Template:** `assets/spend-cap/deploy/deny-policy.json`

## Mandatory 4-Step Safe Execution Protocol

### Step 1: Read-Only Discovery & Leaf Syntax Check
Run strictly read-only inspection first (replace placeholders only after confirming them with the admin):
1. Check active `gcloud` identity and confirm project access:
   ```bash
   gcloud auth list --filter=status:ACTIVE --format="value(account)"
   gcloud projects describe "<YOUR_PROJECT_ID>" --format="value(projectId,projectNumber)"
   ```
2. Check whether `businessaicode.googleapis.com/inference_response` usage entries already exist AND inspect whether recent entries include `jsonPayload.output`:
   ```bash
   gcloud logging read 'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"' --limit=5 --format=json --project="<YOUR_PROJECT_ID>"
   ```
   - **If zero entries exist:** Instruct the admin to enable **Metadata logging** in **Gemini Enterprise -> Settings -> AI developer tools**.
   - **If any recent entry contains `jsonPayload.output`:** **Warn the admin immediately** that **"Prompt and response logging"** is currently enabled on the project. With it on, full prompt/response content passes through Pub/Sub on its way to the Cloud Run service (the service ignores `output` and never stores or logs prompts, code or responses, and Pub/Sub retains unprocessed messages for 10 minutes at most). Recommend turning **"Prompt and response logging"** OFF unless formally required for eDiscovery.
3. List existing IAM deny policies on the project:
   ```bash
   gcloud iam policies list --attachment-point="cloudresourcemanager.googleapis.com/projects/<YOUR_PROJECT_ID>" --kind=denypolicies
   ```
4. Check whether the running admin holds **Deny Admin** (`roles/iam.denyAdmin`) on the **organization** (`<YOUR_ORG_ID>`) and permission to create security groups in Cloud Identity (Deny Admin can only be granted on the organization, never on a project, and Project Owner does not include it; an **organization admin** must grant `roles/iam.denyAdmin` at the org level):
   ```bash
   gcloud organizations get-iam-policy "<YOUR_ORG_ID>" --flatten="bindings[].members" --filter="bindings.role=roles/iam.denyAdmin" --format="table(bindings.role,bindings.members)"
   ```
   - If missing, ask an **organization admin** to grant it (`gcloud organizations add-iam-policy-binding "<YOUR_ORG_ID>" --member="user:<ADMIN_EMAIL>" --role="roles/iam.denyAdmin" --condition=None --quiet`).
5. Validate leaf syntax via `gcloud help` as needed (`gcloud help firestore databases create`, `gcloud help identity groups create`, `gcloud help iam policies create`, `gcloud help scheduler jobs create http`).

### Step 2: Confirm Required Parameters & Guardrails
Confirm every value explicitly before drafting commands:
- `<YOUR_PROJECT_ID>` - GCP project holding the Gemini Enterprise / Antigravity licenses
- `<YOUR_REGION>` - Region for Firestore (`agy-spend-caps`), Cloud Run (`agy-spend-cap`), and Cloud Scheduler (e.g., `us-central1`)
- `<YOUR_ORG_ID>` - Numeric Google Cloud Organization ID
- `<YOUR_CAP_GROUP_EMAIL>` - Dedicated security group email (e.g., `agy-spend-capped@<YOUR_DOMAIN>`)
- `<MONTHLY_CAP_USD>` - Initial monthly per-user USD cap (e.g., `25`)

**Mandatory Safeguards & Operational Gotchas (from `assets/spend-cap/README.md`):**
- **Always start in monitor mode (`ENFORCEMENT_MODE=monitor`):** Meters usage and logs who would be capped without adding anyone to the deny group. Switch to `ENFORCEMENT_MODE=enforce` only after verifying Firestore `usage` totals match expectations.
- **Create the group with `--with-initial-owner=empty`:** Otherwise the admin creating the group is added as an owner/member by default and will be blocked once the deny policy is attached.
- **Add the service account as group `MANAGER` in two separate commands:** Add `MEMBER` first, then run `modify-membership-roles --add-roles=MANAGER` (combining both in one call is rejected).
- **Expect transient push 403s for roughly a minute:** Right after creating the invoker binding on Cloud Run, Pub/Sub push deliveries can fail with 403 while IAM propagates; Pub/Sub retries automatically without losing entries.
- **Keep `--condition=None` on `roles/datastore.user`:** Keeps scripted project IAM bindings idempotent without condition prompts.
- **Cap timing & coverage limits:** This is a **server-side cap, applied within minutes** after spend lands (expect brief overshoot while the group change reaches IAM). In live testing, the block reached Antigravity in under a minute after crossing the cap and access returned in a little over a minute after release (flickering briefly on the way), though Google documents that group propagation can take longer. Usage log entries are best-effort so totals can read slightly low. Users reaching models via direct Vertex AI access, custom gateways, or personal Google Accounts are not covered.
- **What a blocked user sees (troubleshooting):** Antigravity displays only a generic `"Agent execution terminated due to error"`. The underlying reason (`HTTP 403`, `Permission 'businessaicode.locations.generateContent' denied ... due to an IAM deny policy`) is visible only inside **Copy debug info**. Notify users ahead of time that a cap is active and whom to contact; Gemini Enterprise web chat uses a different permission and keeps working.

### Step 3: Print Exact Dry-Run & Rollback Plan, Then Stop for Approval
1. Follow `assets/spend-cap/README.md` step-by-step to print the complete parameterized command plan:
   - API enablement, runtime/invoker SAs, Firestore `agy-spend-caps` DB + TTL (`seen.expireAt`) + `roles/datastore.user`, Pub/Sub topic, Cloud Run deploy (`--source=assets/spend-cap/service` starting with `ENFORCEMENT_MODE=monitor`), invoker IAM binding, Pub/Sub push subscription (`--message-retention-duration=10m`), logging sink, sink publisher binding, Cloud Identity security group (`--with-initial-owner=empty`) + two-step `MANAGER` grant, substituted `assets/spend-cap/deploy/deny-policy.json` deny policy creation, and two Cloud Scheduler jobs (`agy-spend-cap-sweep` and `agy-spend-cap-reset`).
   - Mention optional zero-retention logging exclusion on `_Default` (`agy-spend-cap-zero-retention`) only if the admin does not want usage logs retained in Cloud Logging (noting log-based BigQuery dashboards will then rely on the Firestore **User Caps** source in Tokenomics).
2. Print the complete reverse-order rollback commands right alongside the plan.
3. **STOP and wait for explicit human confirmation** before executing any mutating command.

### Step 4: Verify & Record Local Audit Ledger
1. After an approved deploy, verify `/healthz` plus read-only Firestore `status/service` (`mode`, `monthlyCapUsd`, `updatedAt`) and `usage` documents (`projects/<YOUR_PROJECT_ID>/databases/agy-spend-caps/documents/{status/service,usage}`), then instruct the admin to refresh **AGY Admin Center -> Tokenomics** to view service mode and current-UTC-month per-user **User Caps** (`ok` / `cooldown` / `capped`).
2. Append a concise entry (UTC timestamp, active `gcloud` account, target project ID, `/admin-user-spend-caps` mode `monitor`/`enforce`, and rollback reference) to:
   `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`

## Rollback Procedure
- **Unblock one user immediately:** Run `gcloud identity groups memberships delete --group-email="<YOUR_CAP_GROUP_EMAIL>" --member-email="<USER_EMAIL>" --billing-project="<YOUR_PROJECT_ID>" --quiet` and raise the user's cap in Firestore `overrides` (or disable enforcement with `ENFORCEMENT_MODE=monitor`).
- **Full teardown (reverse order):** Run every `delete` / `remove-iam-policy-binding` command listed under `Remove everything (reverse order)` in `assets/spend-cap/README.md` (`agy-spend-cap-reset` -> `agy-spend-cap-sweep` -> `agy-spend-cap-deny` -> group -> sink -> subscription -> topic -> Cloud Run service -> Firestore DB `agy-spend-caps` -> IAM binding -> invoker SA -> runtime SA).
