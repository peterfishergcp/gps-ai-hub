---
name: wv-update
description: Incrementally checks and updates individual or modified State of West Virginia skills and templates in under 1 second using SHA-256 file diffing over HTTPS 443 (zero git required, and no full plugin re-install needed)—preserving user skill toggles and Gemini Enterprise settings. Use when a user says /wv-update, "/wv-update <skill-name>", "update my West Virginia skills", "sync only updated skills", or "install the latest skill update".
---

# West Virginia Incremental Skill & Suite Updater (`/wv-update`)

Update **only new or modified skills in under 1 second**—without wiping or reinstalling all 7 zero-footprint WV plugins, and with **zero `git` required** on state corporate laptops.

## Step 1: Run the Zero-Git Incremental SHA-256 Sync Engine (Default — `< 1 Second`)

Run the bundled `incremental-sync.mjs` script using Antigravity's built-in Node runtime:

- **To incrementally check & update ALL changed/new skills & sidecars across all 7 plugins:**
  ```bash
  node ~/.gemini/config/plugins/wv-onboarding/skills/wv-update/scripts/incremental-sync.mjs
  ```
- **To incrementally update or repair ONE specific skill** (for example, if the user says `/wv-update wv-dashboard` or `/wv-update model-guide`):
  ```bash
  node ~/.gemini/config/plugins/wv-onboarding/skills/wv-update/scripts/incremental-sync.mjs --skill <skill-id>
  ```
- **To preview available updates without writing to disk (`--check`):**
  ```bash
  node ~/.gemini/config/plugins/wv-onboarding/skills/wv-update/scripts/incremental-sync.mjs --check
  ```

### What `incremental-sync.mjs` Does Automatically:
1. Fetches `https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/wv-antigravity-suite/version-manifest.json` over HTTPS `443`.
2. Compares the SHA-256 hash of every local skill and sidecar file in `~/.gemini/config/plugins/<plugin>/` against `version-manifest.json`.
3. Downloads **only** the specific files whose SHA-256 hash changed (or any newly added skill), removes deprecated legacy `wv-connectors` and `wv-coordinator` folders on upgrade, writes updates atomically in place, and **preserves**:
   - Your per-skill enable/disable toggles (`SKILL.md.disabled` / `skill-toggles.json`),
   - Your personal skills (`~/.gemini/config/skills/`), and
   - Your Personal Memory (`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`).

> **Tip for 1-Click UI Updates:** Users can also click **`Sync Updates`** directly inside the **`WV Skills`** panel in Antigravity's left sidebar (`Plugins -> WV Skills`) to run this incremental sync without typing a command!

---

## Step 2: Optional Full Suite Re-Install (Only When a New Sidecar or MCP Binary Is Added)

If a major suite upgrade adds a brand-new plugin or UI sidecar (such as `WV Preview`), download the pinned release installer (`wv-v2.3.11`), inspect it if desired, and execute it (verifies `wv-antigravity-suite.zip.sha256` fail-closed before extracting; zero `/tmp` writes):
```powershell
$Tag = "wv-v2.3.11"
$s = Join-Path $env:USERPROFILE ".gemini\config\.install_stage_dl"
New-Item -ItemType Directory -Force -Path $s | Out-Null
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Tag/projects/wv-antigravity-suite/scripts/install-wv-suite.ps1" -OutFile (Join-Path $s "install-wv-suite.ps1")
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $s "install-wv-suite.ps1") -Ref $Tag
Remove-Item -Recurse -Force $s
```
*(Or run the bundled copy directly: `bash ~/.gemini/config/plugins/wv-onboarding/skills/wv-update/scripts/install-wv-suite.sh --ref wv-v2.3.11` on macOS/Linux or `install-wv-suite.ps1 -Ref wv-v2.3.11` on Windows PowerShell. All downloads verify `.zip.sha256` fail-closed and stage strictly inside `~/.gemini/config/`.)*
