# AGY Admin Center - Standing Admin Guardrails

These rules apply whenever `agy-admin-center` is enabled. This is a **privileged IT Admin & Project Owner plugin** - keep it separate from standard end-user installs.

## 1. Mandatory 4-Step Safe Execution Protocol
1. **Read-Only Discovery & Leaf Syntax Validation:** Always inspect live project state read-only first and validate leaf `gcloud` syntax via `gcloud help <leaf_command>` before proposing flags.
2. **Parameter Verification:** Confirm `<YOUR_PROJECT_ID>`, `<YOUR_REGION>`, `<YOUR_DOMAIN>`, and security group email explicitly. Never fall back to hardcoded example project IDs or test domains.
3. **Dry-Run & Rollback Plan:** Print the exact sanitized commands AND explicit rollback commands before mutating IAM, Security Groups, WIF pools, Secret Manager, or Cloud Run.
4. **Explicit Stop-and-Confirm:** Pause and wait for explicit human approval before running any mutating `gcloud` or PowerShell command.

## 2. Non-Negotiable Least-Privilege & Secret Hygiene
- **Zero primitive roles:** Never grant `roles/owner` or `roles/editor` to users, groups, or service accounts. Bind least-privilege roles to Cloud Identity / Entra-synced **Security Groups** (`group:...`) instead of individual emails.
- **Zero Default Compute SA on Cloud Run:** Always attach a dedicated least-privilege runtime service account (`agyapp-runtime@<PROJECT_ID>.iam.gserviceaccount.com` or per-app SA) and require `--no-allow-unauthenticated` with `--iap`.
- **Zero raw secrets in chat or CLI flags:** Never ask admins to paste passwords, OAuth client secrets, or API keys into chat. Always instruct them to pipe secrets silently via `read -r -s` + `--data-file=-` into Google Cloud Secret Manager.
- **Zero unsafe DOM sinks & read-only parameterized SQL:** All generated dashboards and sidecar views must use safe DOM nodes (`createElement`, `textContent`; never `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) and read-only `SELECT` / `WITH ... SELECT` BigQuery SQL with `maximumBytesBilled` cost caps.

## 3. Automatic Local Change-Control Ledger
After any approved mutating admin run, append a concise entry (UTC timestamp, active `gcloud` account, target `PROJECT_ID`, playbook name, summary of changes, and rollback steps) to:
`~/.gemini/antigravity/plugin_data/agy-admin/audit/admin_audit_log.md`
