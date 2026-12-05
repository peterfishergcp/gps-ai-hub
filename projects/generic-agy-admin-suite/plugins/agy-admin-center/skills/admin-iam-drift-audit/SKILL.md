---
name: admin-iam-drift-audit
description: Runs a read-only IAM, Service Account, Secret Manager, and Cloud Run security posture audit across a GCP project - flagging primitive roles (roles/owner, roles/editor), default compute service accounts on Cloud Run, user-managed SA JSON keys, unauthenticated Cloud Run services, and inline env-var secrets, with exact remediation and rollback commands. Trigger on /admin-iam-drift-audit, "audit project IAM drift", "check for roles/owner or editor", "find unauthenticated Cloud Run services", or "run project security posture audit". Don't use for modifying IAM without explicit confirmation or auditing application source code (use /security-audit).
---

# Admin IAM & Cloud Run Drift Audit

**Category:** Security & Permissions | **Risk Level:** Read-Only (Default) / Remediation Requires Explicit Confirmation | **Origin:** `PF-AGY-ADMIN`

## Step 1: Leaf Syntax Validation & Scope Confirmation
Confirm `<YOUR_PROJECT_ID>` and optional `<YOUR_REGION>`. Validate leaf syntax via `gcloud help projects get-iam-policy`, `gcloud help iam service-accounts list`, `gcloud help iam service-accounts keys list`, and `gcloud help run services list`.

## Step 2: Read-Only 5-Point Posture Scan
Execute read-only checks with `--format` / `--limit` data reduction (never print secret values):
1. **Primitive & Direct-User Role Drift:** Inspect `gcloud projects get-iam-policy "<YOUR_PROJECT_ID>" --format="json(bindings)"` and flag:
   - Any `roles/owner` or `roles/editor` binding (especially on human users or runtime SAs).
   - Direct `user:` bindings that should be migrated to a Cloud Identity / Entra-synced `group:`.
2. **Service Account Key Hygiene:** List project SAs (`gcloud iam service-accounts list --project="<YOUR_PROJECT_ID>" --limit=50 --format="table(email,disabled)"`) and check for `USER_MANAGED` JSON keys (`--managed-by=user`).
3. **Cloud Run Auth & Runtime SA Check:** List Cloud Run services (`gcloud run services list --project="<YOUR_PROJECT_ID>" --limit=50 --format="json(metadata.name,metadata.namespace,spec.template.spec.serviceAccountName,status.url)"`) and check IAM policies (`gcloud run services get-iam-policy`) to flag:
   - Any `allUsers` or `allAuthenticatedUsers` `roles/run.invoker` binding (`--allow-unauthenticated` exposure).
   - Any service running as `*-compute@developer.gserviceaccount.com` instead of `agyapp-runtime` or a dedicated least-privilege SA.
4. **Inline Secret Env-Var Check (Names Only):** Inspect env var names on Cloud Run services for secret-like names (`API_KEY`, `SECRET`, `PASSWORD`, `TOKEN`, `PRIVATE_KEY`) supplied as plain `value:` instead of `valueFrom.secretKeyRef` (Secret Manager). Never print env values.
5. **IAP Verification:** Confirm internal web services have IAP enabled and `roles/iap.httpsResourceAccessor` scoped to approved groups or domains.

## Step 3: Severity-Ranked Scorecard & Stop-and-Confirm Remediation
Output a crisp table (`CRITICAL` / `HIGH` / `MEDIUM` / `PASS`) with exact findings and proposed `gcloud` remediation commands + rollback steps.
- **STOP and ask for explicit Admin confirmation** before applying any IAM removal, service account switch, or Cloud Run update.
- If the admin approves any remediation, append the executed commands and rollback commands to `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
Save the pre-change IAM policy JSON (`gcloud projects get-iam-policy "<YOUR_PROJECT_ID>" --format=json`) locally in `~/.gemini/antigravity/plugin_data/agy-admin/audit/` before any approved edit so `gcloud projects set-iam-policy` can restore prior bindings if needed.
