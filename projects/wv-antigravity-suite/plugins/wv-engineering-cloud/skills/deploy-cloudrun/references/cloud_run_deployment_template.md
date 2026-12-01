# Cloud Run Deployment Template

**Instructions:** Place a filled-out copy of this template in your **`Antigravity Templates`** folder on Google Drive (or share a link to it when asking Antigravity to publish or share your app). **Security Note:** Never paste raw passwords, API keys, or `.json` service-account keys into this document. Reference **Google Cloud Secret Manager** secret names only.

- **Project ID:** `<project_name>`
- **Region:** `<region>` *(default: `us-east4`)*
- **Access Mode:** `iap` *(internal SSO only — no public access)*
- **Authorized Principals / Entra Groups (if internal/IAP):** `@wv.gov`
- **Runtime Service Account:** `wvapp-runtime@<project_name>.iam.gserviceaccount.com` *(or dedicated `wvapp-sa@<project_name>.iam.gserviceaccount.com`)*
- **Create Service Account if Missing?:** `no` *(set `no` when using an IT-managed shared runtime SA; `yes` to auto-create a per-service SA)*
- **Service Name (optional):** *(leave blank to auto-generate `<app-topic>-<user-email-prefix>`)*
