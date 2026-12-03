---
name: refresh-skills-automation
description: Refreshes installed West Virginia Antigravity Suite skills right now via incremental SHA-256 sync (/wv-update, zero git required) and creates a weekly scheduled automation (default Mondays 8:00 AM in the user's IANA timezone) so skills stay current automatically while preserving personal skills, skill toggles, and workspace memory. Trigger on /refresh-skills-automation, "refresh skills automation", "auto-refresh my skills", "weekly skills refresh", "schedule skill updates", or "keep my plugins updated automatically". Don't use for modifying user_config.json to auto-enable automations without user action or deleting personal skills.
---

# Refresh Skills & Weekly Automation (`/refresh-skills-automation`)

Run an immediate zero-git incremental skill refresh for the **West Virginia Antigravity Suite** and set up a recurring weekly scheduled automation in Antigravity's **Automations** panel.

> **Dual-install rule:** Default to **West Virginia Antigravity Suite** (`wv-onboarding` / `/wv-update` / sidecar `wv-weekly-skills-refresh`). If the user's prompt explicitly names **Generic Antigravity Suite**, target that suite's updater script and sidecar slug instead.

## Step 1 - Run an Immediate Skill Refresh Now

Execute the bundled zero-git SHA-256 sync script over HTTPS 443 (preserves per-skill enable/disable toggles, `~/.gemini/config/skills/` personal skills, and `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`):

- **macOS / Linux:**
  ```bash
  node ~/.gemini/config/plugins/wv-onboarding/skills/wv-update/scripts/incremental-sync.mjs
  ```
- **Windows PowerShell:**
  ```powershell
  node "$env:USERPROFILE\.gemini\config\plugins\wv-onboarding\skills\wv-update\scripts\incremental-sync.mjs"
  ```
- **Fallback if `node` is not on `PATH`:** Tell the user to open **`WV Skills`** in the left sidebar (`Plugins -> WV Skills`) and click **`Sync Updates`** (runs inside the built-in sidecar runtime with zero `node` on `PATH` required).
- Report briefly what changed (number of skills checked, added, or updated, or confirm everything is already up to date). If a newer suite release includes sidecar UI updates beyond `wv-v2.3.12`, note that reloading Antigravity (or running the pinned 1-line installer) restarts the updated sidecars.

## Step 2 - Confirm the User's IANA Timezone & Weekly Slot

1. Read `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/profile/identity.md` (if present) for the user's timezone.
2. Always use a valid **IANA timezone name** (such as `America/New_York`, `America/Chicago`, `America/Denver`, `America/Los_Angeles`, or `Europe/London` - never 3-letter abbreviations like `EST` or `PST`).
3. Default weekly cadence: **Every Monday at 8:00 AM** (`CRON_TZ=America/New_York 0 8 * * 1`, substituting the user's detected/preferred IANA timezone). If the user requests another day or time (for example Fridays at 4:00 PM), use their requested 5-field cron expression.

## Step 3 - Create the Weekly Scheduled Automation (`sidecar.json`)

Before writing the file, post a short 1-sentence note telling the user you are creating the **`WV Weekly Skills Refresh`** weekly automation.

Write `~/.gemini/config/sidecars/wv-weekly-skills-refresh/sidecar.json` (on Windows: `%USERPROFILE%\.gemini\config\sidecars\wv-weekly-skills-refresh\sidecar.json`) using `write_file`:

```json
{
  "builtin": "schedule",
  "args": [
    "CRON_TZ=America/New_York 0 8 * * 1",
    "agentapi",
    "new-conversation",
    "--",
    "Run /wv-update for the West Virginia Antigravity Suite: execute incremental-sync.mjs to check for and install any new or updated skills via SHA-256 diff while preserving personal skills, toggles, and memory in ~/.gemini/antigravity/plugin_data/wv-antigravity/memory/. Summarize any added or updated skills in 3 crisp bullets (or confirm all skills are already current)."
  ],
  "restart_policy": "always",
  "display_name": "WV Weekly Skills Refresh",
  "description": "Every Monday at 8:00 AM (America/New_York), runs /wv-update to incrementally refresh West Virginia Antigravity Suite skills via SHA-256 diff while preserving toggles and personal memory."
}
```

*(Replace `America/New_York` and the cron time in both `args[0]` and `description` with the user's actual IANA timezone and preferred day/time. Keep `"--"` right before the prompt string.)*

## Step 4 - Hand Off Activation Safely (Never Auto-Enable)

- **Do NOT edit `user_config.json`** to auto-enable the automation. Always let the user toggle it on directly.
- Share:
  1. The refresh result from Step 1 (counts of added/updated/unchanged skills).
  2. The confirmed weekly schedule (day, time, and IANA timezone).
  3. The direct action link to enable or edit the schedule: `[Open Automations Dashboard](sidecar://dashboard)`
  4. A quick tip that they can reply with a different day/time (e.g., *"change it to Friday at 9 AM Pacific"*) anytime, or click **Run** once in **Automations** to confirm permissions for unattended runs.
