---
name: admin-wif-entra-setup
description: Guides IT Admins and GCP Org Admins through configuring a dedicated 1-provider Microsoft Entra ID Workforce Identity Federation (WIF) pool for Identity-Aware Proxy (IAP) or Gemini Enterprise, enforcing Authorization Code (CODE) flow via Secret Manager, lowercase google.subject email/UPN mapping, attribute.as_user_identifier_1 alternate user identifiers, >200-group token limit protection, and WIF console debug IdP verification. Trigger on /admin-wif-entra-setup, "set up Entra WIF pool", "fix IAP error 701", "configure WIF attribute mapping", or "map Entra groups to GCP". Don't use for pasting raw Entra client secrets into chat.
---

# Admin Microsoft Entra ID Workforce Identity Federation (WIF) Setup

**Category:** Security & Permissions | **Risk Level:** Mutating (Requires Org-Level `roles/iam.workforcePoolAdmin` + Explicit Admin Confirmation) | **Origin:** `PF-AGY-ADMIN`

## Step 1: Gather Required Values (Never Paste Raw Secrets Into Chat)
1. `<GCP_ORG_ID>` - Parent GCP Organization ID (`gcloud projects get-ancestors <PROJECT_ID>`).
2. `<WIF_POOL_ID>` - Globally unique pool ID across all of GCP (e.g., `<agency>-iap-reviewers-pool`).
   - **Critical IAP Rule (Prevents HTTP 400 Error 701):** Any WIF pool attached to IAP MUST contain **exactly 1** identity provider. Never reuse a multi-provider pool.
3. `<ENTRA_TENANT_ID>` & `<ENTRA_APP_CLIENT_ID>` (GUIDs from Microsoft Entra Admin Center).
4. `<ENTRA_GROUP_OBJECT_ID>` (GUID of the authorized Security Group).
5. `<SECRET_MANAGER_NAME>` - Secret Manager secret **name** only (never paste the raw Client Secret value in chat; store silently via `read -r -s` + `gcloud secrets versions add ... --data-file=-`).

## Step 2: Leaf Syntax Validation & Read-Only Pre-Flight
Validate `gcloud help iam workforce-pools create`, `gcloud help iam workforce-pools providers create-oidc`, and `gcloud help iap settings set`.
- Check existing pools (`gcloud iam workforce-pools list --location=global --parent="organizations/<GCP_ORG_ID>" --limit=20`) and provider count on `<WIF_POOL_ID>`.
- If the caller lacks Organization-level `roles/iam.workforcePoolAdmin`, output the **Split-Role Handoff** (exact `gcloud` commands for the GCP Org Admin to run separately).

## Step 3: Exact Attribute Mapping & Group-Cap Guardrails
Verify and present the exact plan before **STOPPING for explicit confirmation**:
- **Primary Subject Mapping (prevents case-sensitivity ACL mismatches):**
  `google.subject=assertion.email.lowerAscii()` *(or `assertion.upn.lowerAscii()` / `assertion.preferred_username.lowerAscii()` when `mail` is blank)*
- **Display Name & Group Claims:**
  `google.display_name=assertion.preferred_username`, `google.groups=assertion.groups` *(must emit Entra Object ID `oid` GUIDs, not display names)*
- **Alternate User Identifier (only when primary IdP email differs from Microsoft UPN, e.g., Okta -> Entra):**
  `attribute.as_user_identifier_1=assertion.preferred_username` *(Note: `attribute.as_user_identifier_1..50` carry alternate **user** identifiers only - they do NOT carry Entra security group IDs.)*
- **>150 SAML / >200 OIDC Group Overage Cliff:** In Microsoft Entra Admin Center -> **Token configuration -> Groups claim**, select **Groups assigned to the application** (ID token format: **Group ID**) and assign `<ENTRA_GROUP_OBJECT_ID>` under **Enterprise applications -> Users and groups**.
- **Security Flow:** Use OIDC Authorization Code (`CODE`) flow with client secret loaded from Secret Manager; leave Implicit Grant checkboxes (`Access tokens` and `ID tokens`) **unchecked** in Entra.
- **Exact Callback URL to paste into Entra -> Authentication -> Web -> Redirect URIs:**
  `https://auth.cloud.google/signin-callback/locations/global/workforcePools/<WIF_POOL_ID>/providers/<PROVIDER_ID>`

## Step 4: Verify With WIF "debug IdP" & Live Incognito Test
1. Open the Google Cloud WIF console and click **debug IdP** to confirm exact `google.subject`, `google.groups`, and any `attribute.as_user_identifier_1` claims at sign-in.
2. Test 1 authorized group member (succeeds) and 1 non-member (blocked fail-closed) in Incognito windows.
3. Log the change in `~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`.

## Rollback Procedure
- Disable provider without deleting pool: `gcloud iam workforce-pools providers update-oidc <PROVIDER_ID> --workforce-pool=<WIF_POOL_ID> --location=global --disabled --quiet`
- Revert IAP binding on Cloud Run back to prior Google Identity config if needed.
