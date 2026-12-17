---
name: agy-admin-update
description: Incrementally checks and updates installed Public Sector Antigravity Admin Suite (AGY Admin Center) skills and sidecar UI in under 1 second from pinned release tag agy-admin-v1.6.2 via path-confined SHA-256 diffing over HTTPS 443 (zero git required) while preserving local admin_audit_log.md, admin_config.json, snapshots, toggles, and personal skills. Trigger on /agy-admin-update, "update admin plugin", "sync AGY Admin Center", or "check for admin playbook updates". Don't use for modifying end-user Generic Antigravity Suite plugins (use /agy-update).
---

# Incremental Admin Suite Updater (`/agy-admin-update`)

**Category:** Configurations & Governance | **Risk Level:** Local Config Update Only (`~/.gemini/config/plugins/agy-admin-center/`) | **Origin:** `PF-AGY-ADMIN`

## How to Run
Execute the hardened, path-confined incremental SHA-256 updater (strictly confined to `~/.gemini/config/plugins/agy-admin-center/`, HTTPS + `raw.githubusercontent.com` host-locked, zero temp writes, preserves `~/.gemini/antigravity/plugin_data/agy-admin/`):

- **macOS / Linux / Cloud Shell (pinned release tag `agy-admin-v1.6.2`):**
  ```bash
  node ~/.gemini/config/plugins/agy-admin-center/skills/agy-admin-update/scripts/incremental-sync.mjs --ref agy-admin-v1.6.2
  ```
- **Windows PowerShell:**
  ```powershell
  node "$env:USERPROFILE\.gemini\config\plugins\agy-admin-center\skills\agy-admin-update\scripts\incremental-sync.mjs" --ref agy-admin-v1.6.2
  ```
- **Upgrading from an install `1.6.1+`:** Run the single `--ref agy-admin-v1.6.2` command above, then reload the Antigravity window.
- **Upgrading from an install older than `1.6.1`:** Run the updater **twice**, then **reload the Antigravity window**:
  1. Run 1 (`--ref agy-admin-v1.6.2`): the prior updater brings all updated skills, sidecar files, and the `1.6.2` updater.
  2. Run 2 (same command again): the `1.6.2` updater verifies and writes `README.md` and `plugin.json` (`1.6.2`) after skills and sidecar files succeed.
  - **One-step alternative:** Re-run `install-agy-admin.sh --ref agy-admin-v1.6.2` (macOS/Linux) or `install-agy-admin.ps1 -Ref agy-admin-v1.6.2` (Windows), then reload the Antigravity window.

- **Dry-run preview (no files modified):** append `--dry-run`.
- **Single-skill refresh:** append `--skill <skill-name>`.
- **Corporate TLS Proxy CA Support (Zero Weakened TLS):** `incremental-sync.mjs` enforces TLS 1.2+ (`rejectUnauthorized: true`) and automatically loads CA PEM bundles from `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `~/.gemini/config/.corp-ca.pem`, and standard OS CA paths. On macOS endpoints behind a TLS-inspecting proxy whose root CA lives only in System Keychain, run once: `security find-certificate -a -p /Library/Keychains/System.keychain > ~/.gemini/config/.corp-ca.pem` (or re-run the tag-pinned `install` script with `curl --proto '=https' --tlsv1.2`, which uses Apple Security.framework natively and verifies SHA-256).
- **Pinned source manifest:** host `raw.githubusercontent.com`, repo `peterfishergcp/gps-ai-hub`, tag `agy-admin-v1.6.2`, path `projects/generic-agy-admin-suite/version-manifest.json` (SHA-256 verified before writing every file).

## Rollback Procedure
Re-run the updater or suite installer with `--ref <prior-release-tag>` (e.g., `--ref agy-admin-v1.1.1`) to roll back cleanly; local audit logs in `~/.gemini/antigravity/plugin_data/agy-admin/audit/` are never deleted.
