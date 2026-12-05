# Scheduled Automations (Opt-In Cron)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

Packages four zero-idle-CPU scheduled automations (`"builtin": "schedule"`) directly inside an **opt-in** Antigravity plugin (`"disabled": true` by default so background schedules never run until a user explicitly turns them on).

## Bundled Schedules (Default Timezone: `America/New_York` - Customizable via `/automations`)

1. **Morning Kickoff Brief** (`Weekdays 8:30 AM`): Runs `/daily-brief` across `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/` and any connected MCPs (remote HTTPS Gemini Enterprise MCP), surfacing Top 3 daily priorities, `P0`/`P1` Action Items, and `>21d` stale stakeholder alerts.
2. **Twice-Daily Follow-Up Action Plan** (`Weekdays 9:30 AM & 2:30 PM`): Runs `/followup-plan` to audit completed items, update `followups/latest_action_plan.md` and `action_items.md`, and prepare `[Draft-Only]` replies.
3. **Evening Notes & Memory Compactor** (`Weekdays 6:00 PM`): Runs `/meeting-notes` maintenance to compact Tier-1 notes older than 7 days into Tier-2 bullets across `initiatives/*/running_notes.md` and refresh contact staleness flags.
4. **Friday 3-Altitude Weekly Impact** (`Fridays 4:00 PM`): Runs `/weekly-impact` to write `weekly/YYYY-WXX.md` and append weekly outcomes to `impact/ledger.json` for 1:1s and quarterly reviews.

## How to Enable
1. Toggle on **Scheduled Automations (Opt-In)** inside **`Extensions -> WV Skills`** (or on the Customizations page).
2. Run **`/automations`** to set your IANA timezone, then toggle individual schedules anytime in the Antigravity **Automations** dashboard (`sidecar://dashboard`).
