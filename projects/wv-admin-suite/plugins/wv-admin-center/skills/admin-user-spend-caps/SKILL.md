---
name: admin-user-spend-caps
description: Deploys or audits a server-side per-user Antigravity spend cap (Cloud Logging sink -> Pub/Sub -> Cloud Run -> Firestore -> Cloud Identity group -> IAM deny policy) for reseller-billed or channel-billed projects where Cloud Billing per-user spend caps are unavailable. Trigger on /admin-user-spend-caps, "set up per-user spend caps", "reseller billing user caps", or "cap Antigravity spend per user". Don't use for Cloud Billing project-level monthly spend limits on direct billing accounts (use /admin-adoption-dashboard).
---

# Admin Per-User Spend Caps (Server-Side, Reseller Billing Option)

**Category:** Tokenomics & Billing Guardrails | **Risk Level:** Read-Only Discovery / Deployment Requires Explicit Confirmation | **Origin:** `PF-WV-ADMIN`

Use this playbook when a project is billed through a reseller or channel partner and Cloud Billing per-user spend caps are unavailable. It provides a **server-side cap, applied within minutes**, without installing anything on end-user laptops. It **stores the user's email and usage totals; never prompts, code or responses**.

## Architecture & Operational Notes
- **Pipeline:** Gemini Enterprise `businessaicode.googleapis.com/inference_response` usage logs -> Logging sink -> Pub/Sub push subscription -> private `--no-allow-unauthenticated --ingress=internal` Cloud Run service (`agy-spend-cap`) -> Firestore (`agy-spend-caps` `usage` + `overrides` + `status/service` collections) -> Cloud Identity security group (`YOUR_CAP_GROUP_EMAIL`) -> project IAM deny policy on `businessaicode.googleapis.com/locations.generateContent` (Gemini Enterprise web chat keeps working).
- **Dashboard telemetry (`status/service` + current UTC month `usage`):** The Cloud Run service writes `status/service` (`mode`: `monitor` or `enforce`, `monthlyCapUsd` default cap, `velocityCapUsd`, `costBasis`, and `updatedAt` refreshed every 5 minutes) and monthly usage docs `usage/YYYY-MM_email`. `WV Admin Center -> Tokenomics` reads both read-only and filters rows/totals strictly to the current UTC month (`YYYY-MM`).
- **Important caveats:**
  - The cap applies after usage logs are emitted, so brief overshoot is possible while group membership updates reach IAM. In testing, the block reached Antigravity in under a minute, access returned in a little over a minute after release (flickering briefly on the way), and Google documents that group changes can take longer. Usage log delivery is best-effort and covers Antigravity model traffic routed through Gemini Enterprise (not direct Vertex AI access, custom gateways, or personal Google Accounts).
  - Always **start in `ENFORCEMENT_MODE=monitor`** to meter and verify per-user totals first, then switch to `enforce` once validated.
  - Keep **Prompt and response logging** OFF unless formally approved; if enabled, full entries traverse Pub/Sub (max 10-minute unacked retention) before the service ignores response bodies and stores only user email and usage totals.

## Step 1: Read-Only Discovery & Leaf Syntax Validation
Run read-only discovery before proposing mutations, never printing secret values or prompt bodies:
1. **Check for `inference_response` usage entries:**
   ```bash
   gcloud logging read 'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"' --limit=5 --project="<YOUR_PROJECT_ID>" --format="json(timestamp,labels,jsonPayload.metadata)"
   ```
2. **Check whether "Prompt and response logging" is ON:** Inspect whether recent entries contain `jsonPayload.output` (`--log-filter` or `gcloud logging read 'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response" AND jsonPayload.output:*' --limit=1 --project="<YOUR_PROJECT_ID>" --format="value(timestamp)"`). If any match returns, **warn the admin** that Prompt and response logging is ON so full content traverses Pub/Sub before being ignored, and recommend turning it OFF unless formally approved.
3. **Check existing IAM deny policies on the project:**
   ```bash
   gcloud iam policies list --attachment-point=cloudresourcemanager.googleapis.com/projects/<YOUR_PROJECT_ID> --kind=denypolicies
   ```
4. **Verify caller IAM role (`roles/iam.denyAdmin`) at the organization level and group-creation rights:** `roles/iam.denyAdmin` can **only** be granted on the organization, not on a project (a project-level grant is rejected), and Project Owner does not include it. Check organization-level bindings read-only:
   ```bash
   gcloud organizations get-iam-policy "<YOUR_ORG_ID>" --flatten="bindings[].members" --filter="bindings.role:roles/iam.denyAdmin" --format="table(bindings.role,bindings.members)"
   ```
   Also verify Project Owner (or matching service admin roles) on `<YOUR_PROJECT_ID>` and permission to create groups in Cloud Identity. If `roles/iam.denyAdmin` is missing, an **organization admin** must grant it at organization scope (`gcloud organizations add-iam-policy-binding "<YOUR_ORG_ID>" --member="user:<ADMIN_EMAIL>" --role=roles/iam.denyAdmin --condition=None`).
5. **Validate leaf `gcloud` flags** (`gcloud help firestore databases create`, `gcloud help iam policies create`, `gcloud help identity groups create`) if CLI behavior varies.

## Step 2: Parameter Verification
Confirm all 5 parameters explicitly with the admin before printing commands:
- `<YOUR_PROJECT_ID>`: project holding Gemini Enterprise licenses
- `<YOUR_REGION>`: Cloud Run / Firestore / Scheduler region (for example `us-east4` or `us-central1`)
- `<YOUR_ORG_ID>`: numeric Google Cloud organization ID
- `<YOUR_CAP_GROUP_EMAIL>`: dedicated security group email (for example `agy-spend-capped@<YOUR_DOMAIN>`)
- `<MONTHLY_CAP_USD>`: per-user monthly USD cap (must start with `ENFORCEMENT_MODE=monitor`)

## Step 3: Bundled Deployment Guide, Gotchas & Stop-and-Confirm
Use the bundled deployment guide [`assets/spend-cap/README.md`](assets/spend-cap/README.md), Cloud Run source [`assets/spend-cap/service/`](assets/spend-cap/service/), and deny policy template [`assets/spend-cap/deploy/deny-policy.json`](assets/spend-cap/deploy/deny-policy.json) for the exact step-by-step commands, settings table (`COST_BASIS`, `VELOCITY_CAP_USD`, `COOLDOWN_MIN`, `EXEMPT_USERS`, Firestore `overrides`), and optional zero-retention `_Default` exclusion.

Critical deployment gotchas from [`assets/spend-cap/README.md`](assets/spend-cap/README.md):
- **Create the cap group with `--with-initial-owner=empty`:** Otherwise the admin creating the group is added as a member and will be blocked once the deny policy takes effect.
- **Two commands for the manager role:** Adding `MEMBER` and `MANAGER` in a single `identity groups memberships add` call is rejected; add the `agy-spend-cap` service account as `MEMBER` first, then run `modify-membership-roles --add-roles=MANAGER`.
- **Transient 403s (~1 minute) on push delivery:** Newly created Pub/Sub push subscriptions return `403` briefly until the `roles/run.invoker` binding propagates; Pub/Sub retries without losing usage events.
- **`--condition=None` on `roles/datastore.user`:** Keeps subsequent scripted `add-iam-policy-binding` calls working without conditional binding prompts.
- **Replace `YOUR_CAP_GROUP_EMAIL` in `assets/spend-cap/deploy/deny-policy.json`** before running `gcloud iam policies create agy-spend-cap-deny`.
- **Optional zero-retention log exclusion:** When enabled on `_Default`, `WV Admin Center -> Tokenomics` continues showing per-user totals from the read-only `User Caps` Firestore `usage` source (`databases/agy-spend-caps/documents/usage`).

**STOP and wait for explicit Admin confirmation** after printing the parameterized dry-run plan and rollback commands.

## Step 4: Audit Ledger Entry
After any approved mutating step completes, append a timestamped change-control record (UTC timestamp, active `gcloud` account, `<YOUR_PROJECT_ID>`, `/admin-user-spend-caps`, mode `monitor`/`enforce`, and rollback reference) to `~/.gemini/antigravity/plugin_data/wv-admin/audit/admin_audit_log.md`.

## Troubleshooting & Blocked User Experience
- **What a blocked user sees in Antigravity:** The client shows only a generic message: `"Agent execution terminated due to error"`. The real reason — HTTP `403`, denied on `businessaicode.locations.generateContent` due to an IAM deny policy — appears only under **Copy debug info**. Tell end users in advance that a monthly cap is active and who to contact, because Antigravity does not surface the cap message directly. Gemini Enterprise web chat uses a different permission and remains accessible.
- **Unblock propagation:** In testing, access returned in a little over a minute after removing the user from `<YOUR_CAP_GROUP_EMAIL>` (or lifting via Firestore `overrides`), with brief flicker while IAM converged; Google documents that group membership changes can take longer.

## Rollback Procedure
- **Immediate single-user unblock:** Follow `Let one user back in right now` in [`assets/spend-cap/README.md`](assets/spend-cap/README.md) (`gcloud identity groups memberships delete --group-email="<YOUR_CAP_GROUP_EMAIL>" --member-email="<USER_EMAIL>" --billing-project="<YOUR_PROJECT_ID>"`) and update the user's Firestore `overrides` document (`monthlyCapUsd` or `exempt: true`).
- **Full teardown:** Run the reverse-order delete sequence in [`assets/spend-cap/README.md`](assets/spend-cap/README.md) (`Remove everything (reverse order)`: delete Cloud Scheduler jobs, IAM deny policy `agy-spend-cap-deny`, Cloud Identity group, Logging sink, Pub/Sub subscription/topic, Cloud Run service, Firestore database `agy-spend-caps`, IAM binding, and both service accounts).
