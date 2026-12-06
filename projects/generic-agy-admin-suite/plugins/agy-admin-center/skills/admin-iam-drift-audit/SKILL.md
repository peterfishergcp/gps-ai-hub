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
1. **Primitive & Direct-User Role Drift:** Inspect `gcloud projects get-iam-policy "<YOUR_PROJECT_ID>" --format="json(bindings)"` and flag any `roles/owner`, `roles/editor`, project-wide `roles/iam.serviceAccountAdmin` on non-admin groups, or direct `user:` bindings.
2. **Service Account Key Hygiene:** Check for `USER_MANAGED` JSON keys (`--managed-by=user`).
3. **Cloud Run Auth & Runtime SA Check:** Flag `allUsers` / `allAuthenticatedUsers` `roles/run.invoker` bindings and any service running as `*-compute@developer.gserviceaccount.com` instead of `agyapp-runtime` or a dedicated SA.
4. **Inline Secret Env-Var Check (Names Only):** Flag secret-like env var names (`API_KEY`, `SECRET`, `PASSWORD`, `TOKEN`, `PRIVATE_KEY`) supplied as plain `value:` instead of `valueFrom.secretKeyRef`. Never print values.
5. **IAP & Org Policy Verification:** Confirm IAP is enabled with group-scoped `roles/iap.httpsResourceAccessor` and verify `constraints/run.allowedIngress` + `constraints/iam.allowedPolicyMemberDomains`.

## Step 3: Severity-Ranked Scorecard & Stop-and-Confirm Remediation
Output a crisp table (`CRITICAL` / `HIGH` / `MEDIUM` / `PASS`) plus a JSON snippet importable into `AGY Admin Center -> Security`. **STOP for explicit Admin confirmation** before executing any remediation.

## Rollback Procedure
Save the pre-change IAM policy JSON (`gcloud projects get-iam-policy "<YOUR_PROJECT_ID>" --format=json`) locally in `~/.gemini/antigravity/plugin_data/agy-admin/audit/` before any approved edit so `gcloud projects set-iam-policy` can restore prior bindings if needed.
