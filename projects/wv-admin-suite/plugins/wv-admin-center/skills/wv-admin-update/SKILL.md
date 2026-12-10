---
name: wv-admin-update
description: Incrementally checks and updates installed West Virginia Antigravity Admin Suite (WV Admin Center) skills and sidecar UI in under 1 second from pinned release tag wv-admin-v1.6.1 via path-confined SHA-256 diffing over HTTPS 443 (zero git required) while preserving local admin_audit_log.md, admin_config.json, snapshots, toggles, and personal skills. Trigger on /wv-admin-update, "update admin plugin", "sync WV Admin Center", or "check for admin playbook updates". Don't use for modifying end-user WV Antigravity Suite plugins (use /wv-update).
---

# Incremental Admin Suite Updater (`/wv-admin-update`)

**Category:** Configurations & Governance | **Risk Level:** Local Config Update Only (`~/.gemini/config/plugins/wv-admin-center/`) | **Origin:** `PF-WV-ADMIN`

## How to Run
Execute the hardened, path-confined incremental SHA-256 updater (strictly confined to `~/.gemini/config/plugins/wv-admin-center/`, HTTPS + `raw.githubusercontent.com` host-locked, zero temp writes, preserves `~/.gemini/antigravity/plugin_data/wv-admin/`):

- **macOS / Linux / Cloud Shell (pinned release tag `wv-admin-v1.6.1`):**
  ```bash
  node ~/.gemini/config/plugins/wv-admin-center/skills/wv-admin-update/scripts/incremental-sync.mjs --ref wv-admin-v1.6.1
  ```
- **Windows PowerShell:**
  ```powershell
  node "$env:USERPROFILE\.gemini\config\plugins\wv-admin-center\skills\wv-admin-update\scripts\incremental-sync.mjs" --ref wv-admin-v1.6.1
  ```

- **Upgrading from versions older than `1.6.1`:** Older updaters sync only `skills/` and `sidecars/` (including the new `1.6.1` updater). Run the command above **twice** — first with `--ref wv-admin-v1.6.1` (to update skills, sidecar, and the `1.6.1` updater), then a second time (`node ...incremental-sync.mjs --ref wv-admin-v1.6.1`, so the new `1.6.1` updater syncs `README.md` and `plugin.json`) — or run `install-wv-admin.{sh,ps1} --ref wv-admin-v1.6.1` as a one-step alternative. **Reload the Antigravity window afterwards.**
- **Dry-run preview (no files modified):** append `--dry-run`.
- **Single-skill refresh:** append `--skill <skill-name>`.
- **Corporate TLS Proxy CA Support (Zero Weakened TLS):** `incremental-sync.mjs` enforces TLS 1.2+ (`rejectUnauthorized: true`) and automatically loads CA PEM bundles from `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `~/.gemini/config/.corp-ca.pem`, and standard OS CA paths. On macOS endpoints behind a TLS-inspecting proxy whose root CA lives only in System Keychain, run once: `security find-certificate -a -p /Library/Keychains/System.keychain > ~/.gemini/config/.corp-ca.pem` (or re-run the tag-pinned `install` script with `curl --proto '=https' --tlsv1.2`, which uses Apple Security.framework natively and verifies SHA-256).
- **Pinned source manifest:** `projects/wv-admin-suite/version-manifest.json` on immutable tag `wv-admin-v1.6.1` inside `github.com/peterfishergcp/gps-ai-hub` (SHA-256 verified before writing every file).

## Rollback Procedure
Re-run the updater or suite installer with `--ref <prior-release-tag>` (e.g., `--ref wv-admin-v1.1.1`) to roll back cleanly; local audit logs in `~/.gemini/antigravity/plugin_data/wv-admin/audit/` are never deleted.
