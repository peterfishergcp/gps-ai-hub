---
name: admin-wif-entra-setup
description: Guides IT Admins and GCP Org Admins through configuring a dedicated 1-provider Microsoft Entra ID Workforce Identity Federation (WIF) pool for Identity-Aware Proxy (IAP) or Gemini Enterprise, enforcing Authorization Code (CODE) flow via Secret Manager, lowercase google.subject email/UPN mapping, attribute.as_user_identifier_1 alternate user identifiers, >200-group token limit protection, and WIF console debug IdP verification. Trigger on /admin-wif-entra-setup, "set up Entra WIF pool", "fix IAP error 701", "configure WIF attribute mapping", or "map Entra groups to GCP". Don't use for pasting raw Entra client secrets into chat.
---

# Admin Microsoft Entra ID Workforce Identity Federation (WIF) Setup

**Category:** Security & Permissions | **Risk Level:** Mutating (Requires Org-Level `roles/iam.workforcePoolAdmin` + Explicit Admin Confirmation) | **Origin:** `PF-AGY-ADMIN`

## Step 1: Gather Required Values (Never Paste Raw Secrets Into Chat)
1. `<GCP_ORG_ID>` - Parent GCP Organization ID (`gcloud projects get-ancestors <PROJECT_ID>`).
2. `<WIF_POOL_ID>` - Globally unique pool ID (**Critical IAP Rule — Prevents HTTP 400 Error 701:** must contain **exactly 1** identity provider).
3. `<ENTRA_TENANT_ID>` & `<ENTRA_APP_CLIENT_ID>` (GUIDs from Microsoft Entra Admin Center).
4. `<ENTRA_GROUP_OBJECT_ID>` (GUID of the authorized Security Group).
5. `<SECRET_MANAGER_NAME>` - Secret Manager secret **name** only (store silently via `read -r -s` + `gcloud secrets versions add ... --data-file=-`).

## Step 2: Leaf Syntax Validation & Read-Only Pre-Flight
Validate `gcloud help iam workforce-pools create`, `gcloud help iam workforce-pools providers create-oidc`, and `gcloud help iap settings set`. List existing pools read-only; if lacking Org-level `roles/iam.workforcePoolAdmin`, output the Split-Role Handoff for the Org Admin.

## Step 3: Exact Attribute Mapping & Group-Cap Guardrails
- `google.subject=assertion.email.lowerAscii()` *(or `assertion.upn.lowerAscii()` / `assertion.preferred_username.lowerAscii()`)*
- `google.display_name=assertion.preferred_username`, `google.groups=assertion.groups` *(Entra `oid` GUIDs)*
- `attribute.as_user_identifier_1=assertion.preferred_username` *(alternate user identifier only — never security group IDs)*
- **>150 SAML / >200 OIDC Group Overage Cliff:** In Entra -> **Token configuration -> Groups claim**, select **Groups assigned to the application** (format: **Group ID**).
- **Security Flow:** Authorization Code (`CODE`) flow via Secret Manager; leave Implicit Grant checkboxes unchecked.
- **Callback URL:** `https://auth.cloud.google/signin-callback/locations/global/workforcePools/<WIF_POOL_ID>/providers/<PROVIDER_ID>`

## Step 4: Verify With WIF "debug IdP" & Live Incognito Test
Verify claims via console **debug IdP**, test 1 authorized member + 1 non-member in Incognito, and record in `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
Disable provider without deleting pool: `gcloud iam workforce-pools providers update-oidc <PROVIDER_ID> --workforce-pool=<WIF_POOL_ID> --location=global --disabled --quiet` and revert IAP settings if needed.
