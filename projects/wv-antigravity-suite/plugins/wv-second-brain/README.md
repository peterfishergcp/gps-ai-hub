# WV Antigravity — Action Items, Personal Memory & Swarm Prep (`wv-second-brain`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

Adds persistent **Personal Memory** (`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`), the interactive **`WV Antigravity`** side-pane UI (`Extensions -> WV Antigravity` with an AI Inbox **`Action Items`** view, `Suggested to-dos`, `Topics to catch up on`, and a top-right **`Customize`** slider icon), 4-agent parallel swarm orchestration, adversarial pre-meeting coaching, and deterministic anti-slop / outbound scrubbing—with **zero command duplication** alongside `agy-onboarding` (`/wv-onboard`, `/daily-brief`, `/my-voice`) and `agy-connectors` (remote HTTPS Gemini Enterprise MCP).

## Included Slash Skills (8)
- **`/memory`** — Initialize, inspect, search, and update `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/` (role presets: `public-sector`, `pm`, `developer`, `leader`; `action_items.md`; `>21d` stakeholder staleness in `contacts.md`; and 4-file isolated `initiatives/<slug>/`).
- **`/meeting-notes`** — Ingest call transcripts or notes, strip base64 bloat, apply **4-Tier Recency Compaction** (`0-7d`, `8-30d`, `31-90d`, `90d+`) to `running_notes.md`, extract action items to `action_items.md`, and update `Last_Touch_Date` in `contacts.md`.
- **`/meeting-prep`** — T-15m 1-card pre-meeting brief plus an **Adversarial Minto Pyramid (SCQA) Critic** (*Situation -> Complication -> Hard Question -> Counter-Move*).
- **`/followup-plan`** — Sweeps open commitments (auditing already-sent replies first), writes `followups/latest_action_plan.md`, syncs `action_items.md`, and stages `[Draft-Only]` replies.
- **`/swarm-prep`** — Launches 4 bundled subagents concurrently (`wv-context-memory-scout`, `wv-scqa-redteam-critic`, `wv-domain-solution-architect`, `wv-outbound-safety-auditor`) for ~60-second 360-degree milestone prep.
- **`/weekly-impact`** — Friday closeout across **3 Altitudes** (Executive Outcomes, Cross-Team Reusable Assets, Workstream Velocity), saving `weekly/YYYY-WXX.md` and `impact/ledger.json`.
- **`/no-ai-slop`** — Hardlined anti-slop editor cutting 17 common LLM clichés, binary-contrast gimmicks, and em-dash clusters while protecting exact figures and citations.
- **`/outbound-scrub`** — Deterministic secret, PII, unresolved-placeholder (`[CONFIRM: ...]`), and clarity audit (`scrub_and_slop_scanner.mjs` + zero-Node inline regex fallback).
