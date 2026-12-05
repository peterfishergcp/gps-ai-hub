---
name: wv-admin-update
description: Incrementally checks and updates installed West Virginia Antigravity Admin Suite (WV Admin Center) skills and sidecar UI in under 1 second via SHA-256 diffing over HTTPS 443 (zero git required) while preserving local admin_audit_log.md, admin_config.json, toggles, and personal skills. Trigger on /wv-admin-update, "update admin plugin", "sync WV Admin Center", or "check for admin playbook updates". Don't use for modifying end-user WV Antigravity Suite plugins (use /wv-update).
---

# Incremental Admin Suite Updater (`/wv-admin-update`)

**Category:** Configurations & Governance | **Risk Level:** Local Config Update Only (`~/.gemini/config/`) | **Origin:** `PF-WV-ADMIN`

## How to Run
Execute the built-in incremental SHA-256 updater (strictly inside `~/.gemini/config/`, zero `/tmp` writes, preserves `~/.gemini/antigravity/plugin_data/wv-admin/` audit logs and configs):

- **macOS / Linux / Cloud Shell:**
  ```bash
  node ~/.gemini/config/plugins/wv-admin-center/skills/wv-admin-update/scripts/incremental-sync.mjs
  ```
- **Windows PowerShell:**
  ```powershell
  node "$env:USERPROFILE\.gemini\config\plugins\wv-admin-center\skills\wv-admin-update\scripts\incremental-sync.mjs"
  ```

- **Dry-run preview (no files modified):** append `--dry-run`.
- **Single-skill refresh:** append `--skill <skill-name>`.
- **Source manifest:** `https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/wv-admin-suite/version-manifest.json` (verified via SHA-256 digest before writing every file).

## Rollback Procedure
Re-run the suite installer against a prior pinned git tag if you need to revert to an earlier version; local audit logs in `~/.gemini/antigravity/plugin_data/wv-admin/audit/` are never deleted by updates.
