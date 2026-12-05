# Public Sector Antigravity Admin Suite (`v1.1.1`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

A dedicated, **opt-in IT Admin & Project Owner plugin** (`AGY Admin Center`) for **Public Sector IT Admins, Cloud Platform Engineers & GCP Project Owners** - intentionally kept **separate** from the end-user **Generic Antigravity Suite** so standard knowledge workers never see privileged IAM, WIF, or billing commands while IT Admins get turnkey, dry-run-first playbooks, project-wide dashboards, and a closed-loop **`Antigravity Templates`** handoff for `/deploy-cloudrun`.

## Quick Install (Zero-CLI Natural-Language Prompt in Antigravity)

Open **Google Antigravity** (or Cloud Shell) and paste:

```markdown
Install the Public Sector Antigravity Admin Suite (AGY Admin Center) by following the README at https://github.com/peterfishergcp/gps-ai-hub/tree/main/projects/generic-agy-admin-suite
```

Or run the opt-in installer directly (strictly inside `~/.gemini/config/`, zero `/tmp` writes, leaves all end-user plugins untouched):

- **macOS / Linux / Cloud Shell:** `curl -fsSL https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite/scripts/install-agy-admin.sh | bash`
- **Windows PowerShell:** Download and run `scripts/install-agy-admin.ps1` (SHA-256 verified before extraction).
- **Incremental `<1s` Updates:** Run `/agy-admin-update` inside Antigravity.

## What Ships in v1.1.1 (7 Skills Across 6 Governance Categories + 5-Tab UI)

| Category | Skill | Mode | Purpose |
| :--- | :--- | :--- | :--- |
| **1. Setup & Provisioning** | `/admin-project-bootstrap` | Dry-Run + Confirm | Multi-user Cloud Run + IAP & Data Platform (Firestore, Cloud SQL, Secret Manager, BigQuery) provisioning with shared `agyapp-runtime` SA, 15 least-privilege Security Group roles (zero `owner`/`editor`), and **`Antigravity Templates`** Drive config generator. |
| **2. Security & Permissions** | `/admin-iam-drift-audit` | Read-Only | 5-point project IAM, Service Account key, and Cloud Run auth/secret hygiene scanner. |
| **2. Security & Permissions** | `/admin-wif-entra-setup` | Dry-Run + Confirm | Dedicated 1-provider Entra ID WIF pool (`CODE` flow via Secret Manager, lowercase `google.subject`, `attribute.as_user_identifier_1`, >200-group fix, IAP Error 701 guard, `debug IdP`). |
| **3. Configurations & Governance** | `/admin-model-lifecycle` | Read-Only + Staged | Pre-disable Cloud Trace `_AllSpans` SQL impact check before disabling Gemini models in Feature Management. |
| **3. Configurations & Governance** | `/agy-admin-update` | Local Config Sync | `<1s` SHA-256 incremental updater over HTTPS 443 preserving local audit logs and configs. |
| **4. Data Connectors & MCP** | `/admin-sharepoint-preflight` | Read-Only | Day-0 SharePoint Data Ingestion 5-section PowerShell pre-flight (`_api/web` nested `SPWeb`, `Sites.Selected` `Format-List`, Federated Credentials, `recursivelyCrawlNestedSites`, `eeeu_enabled`). |
| **5. Analytics & Dashboards** | `/admin-adoption-dashboard` | Read-Only | 100% serverless project-wide Adoption Funnel, IAM Hygiene & Model Usage dashboard (renders in `AGY Admin Center` + 1-click Chrome/Edge HTML download). |

## 5-Tab `AGY Admin Center` Sidecar UI

1. **Admin Home (Info Center)** - Live GCP Project ID topbar switcher (with automatic local `gcloud` config detection), interactive **What Needs to Get Done** action queue, posture KPIs, **Admin Announcements & Advisories**, and local change-control ledger.
2. **Playbooks (7)** - Antigravity My Hub style 2-column skill cards with instant search, category filter pills, true **1-Click `Run ->`** launching, inline `Edit Prompt`, and `SKILL.md` viewer.
3. **Permissions & Groups** - Full 15-role least-privilege reference matrix and shared `agyapp-runtime` SA posture.
4. **Dashboards** - Launchers for project-wide serverless Adoption and `_AllSpans` Model Lifecycle dashboards.
5. **User Handoff** - Interactive generator for the **`Antigravity Templates`** Google Drive config doc consumed by end users running `/deploy-cloudrun`.

## Provenance & Verification

- **Watermark ID:** `PF-AGY-ADMIN · v1.1.1` (visible in the subtle sidecar UI footer, native `plugin.json` `author`/`homepage`/`repository` metadata, and `version-manifest.json` `provenance` block - zero phone-home or telemetry).
- **8-Gate Admin Audit:** Run `node scripts/verify-admin-suite.mjs` to verify zero unsafe DOM sinks, zero internal leaks/secrets, mandatory rollback guidance, and archive integrity.
