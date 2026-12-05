---
name: agy-admin-update
description: Incrementally checks and updates installed Public Sector Antigravity Admin Suite (AGY Admin Center) skills and sidecar UI in under 1 second via SHA-256 diffing over HTTPS 443 (zero git required) while preserving local admin_audit_log.md, admin_config.json, toggles, and personal skills. Trigger on /agy-admin-update, "update admin plugin", "sync AGY Admin Center", or "check for admin playbook updates". Don't use for modifying end-user Generic Antigravity Suite plugins (use /agy-update).
---

# Incremental Admin Suite Updater (`/agy-admin-update`)

**Category:** Configurations & Governance | **Risk Level:** Local Config Update Only (`~/.gemini/config/`) | **Origin:** `PF-AGY-ADMIN`

## How to Run
Execute the built-in incremental SHA-256 updater (strictly inside `~/.gemini/config/`, zero `/tmp` writes, preserves `~/.gemini/antigravity/plugin_data/agy-admin/` audit logs and configs):

- **macOS / Linux / Cloud Shell:**
  ```bash
  node ~/.gemini/config/plugins/agy-admin-center/skills/agy-admin-update/scripts/incremental-sync.mjs
  ```
- **Windows PowerShell:**
  ```powershell
  node "$env:USERPROFILE\.gemini\config\plugins\agy-admin-center\skills\agy-admin-update\scripts\incremental-sync.mjs"
  ```

- **Dry-run preview (no files modified):** append `--dry-run`.
- **Single-skill refresh:** append `--skill <skill-name>`.
- **Source manifest:** `https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite/version-manifest.json` (verified via SHA-256 digest before writing every file).

## Rollback Procedure
Re-run the suite installer against a prior pinned git tag if you need to revert to an earlier version; local audit logs in `~/.gemini/antigravity/plugin_data/agy-admin/audit/` are never deleted by updates.
