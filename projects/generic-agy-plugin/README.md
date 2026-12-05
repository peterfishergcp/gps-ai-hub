# Generic AGY Plugin — Zero-Footprint Public Sector Antigravity Suite (`v2.1.0`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

A fast-installing, **100% Zero-Footprint** customization suite for **Public Sector** (Federal, State, and Local Government) cohorts onboarding onto **Google Antigravity (`AGY`)** under **Gemini Enterprise (`GE`) Subscription** licenses.

Designed specifically for **strict government corporate laptop policies**:
- **True Zero Footprint (`~/.gemini/config/` Only — Zero `/tmp` Writes, Zero Local MCP Subprocesses):**
  - **Zero Extra Laptop Software & Zero `PATH` Subprocesses:** Runs 100% on Antigravity Desktop's built-in sidecar runtime—shipping **zero** local `mcp_config.json` stdio processes, **zero** standalone `Node.js`, `Python`, `Git`, `npm`, `pip`, `Docker`, or `gcloud` requirements, and **zero** local Administrator prompts.
  - **Zero `/tmp` or Home-Directory Clutter:** Installer staging (`.install_stage_*`), configuration, Personal Memory (`action_items.md`, `initiatives/`, `contacts.md`, `voice.md`), and sidecar state live strictly inside `~/.gemini/config/`—never writing to `/tmp`, `/private/tmp`, `%TEMP%`, or `C:\Users\<user>\`, verified on every build via `node scripts/verify-agy-zero-footprint.mjs` (10-Gate CI & pre-build audit) and removable in 1 command via `scripts/uninstall-agy-suite.sh` / `.ps1`.
  - **Zero Open Firewall Ports & Zero Unapproved Cron Daemons:** Dashboards (`/agy-dashboard`), decks (`/slides`), and flyers (`/doc-design`) render serverlessly via `srcdoc` inside **`Preview`** and standalone `file://` HTML in Chrome/Edge; `agy-twin-automations` ships **disabled (`opt-in`) by default**.
  - **Windows PowerShell 5.1 & State Proxy Hardened:** Writes BOM-free UTF-8 JSON configs, strips `\uFEFF` across all readers, and bundles local SVG icons + offline Noto Emoji PNG fallbacks so SSL-inspected networks never stall.
- **3 Streamlined Left-Sidebar `Plugins` (`v2.0.0`) + Inline `🐻 Ask Clawy` & Built-In `Customizations → Google Workspace`:**
  1. **`My Hub`** *(Antigravity Rainbow **"A"** Icon)* — Unified **AI Inbox** workspace across `Overview 😎` (with **`⚡ Orchestrator`** prompt optimizer, 10-step Quick Adoption Checklist featuring **`1. Connect Google Workspace`**, **`3. Refresh Skills Automation`**, **`4. Remove Demo Data`**, **`5. Sync Hub with Real Data`**, and **`10. AGY Badge!`** with instant-green completion tracking, and **`Stay in sync with Google Antigravity`** updates & video guides), `Action Items 🍪`, `Initiatives 🚦`, `Stakeholders 🌊`, **`TokenEconomics 💎`** (monthly pooled `$` spending cap estimator, `5h`/`24h`/`7d`/`30d` telemetry, 14-day SVG trend chart, and Orchestrator/Workflows/Swarm playbooks), and `Customize ⚙️`.
  2. **`Skills`** *(**Skills Sparkle** Icon)* — Dedicated AI-Inbox Card Grid displaying all **43 curated Public Sector skills** (including **`/agy-sheets-pro`**, **`/deep-research`**, and **`/gemini-frontend-design`**) **plus** automatic discovery of user-authored **`★ My Personal Skills`** (`~/.gemini/config/skills/` & workspace `.gemini/skills/`), inline **`🐻 Ask Clawy`** plain-English skill matcher beside the search bar, `+ New Skill` wizard, `Save My Copy`, Safe Export secret scanner, and `<1s` SHA-256 `Sync Updates`.
  3. **`Preview`** *(**Magnifying Glass** Icon)* — Searchable, newest-first visual preview of Public Sector Dashboards, 16:9 Slide Decks, and Branded Flyers with grouped date dropdown (`Today`/`Yesterday`/`This Week`/`Earlier`), **`NEW`** recency pills, **`Save to Downloads ↓`** (with persistent green banner showing the exact `Downloads/<file>.html` path + `Copy Path`), and **`Open in Browser ↗`**.
  - **Native Google Workspace Connectors:** Connect Google Docs, Sheets, Slides, Drive, Calendar, and Gmail directly under Antigravity's built-in **`Customizations → Marketplace → Google Workspace`** (replacing the legacy GE Connector Hub). Upgrading from `v1.9.x` automatically removes deprecated `agy-connectors` and `agy-coordinator` folders (both in the installer and automatically at sidecar startup / `Sync Updates`).

---

## Visual Tour — The 3 Antigravity Extensions (`v2.0.0`)

### 1. `My Hub` *(Antigravity Rainbow "A" Icon)*

![My Hub — Overview, Quick Adoption Checklist & Updates Hub](./docs/screenshots/my-antigravity-overview.png)

![My Hub — TokenEconomics & Spend Optimization](./docs/screenshots/my-antigravity-tokeneconomics.png)

![My Hub — AI Inbox Action Items & Topics](./docs/screenshots/my-antigravity-action-items.png)

### 2. Dedicated `Skills` *(Skills Icon — 43 Suite Skills + Inline `🐻 Ask Clawy` + `★ My Personal Skills`)*

| `Skills ✨` *(43 Curated Suite Skills + Inline `Ask Clawy`)* | `★ My Personal Skills` *(Auto-Discovered User & Workspace Skills)* |
| :---: | :---: |
| ![Skills Hub — All Skills](./docs/screenshots/my-antigravity-skills.png) | ![Skills Hub — Personal Skills](./docs/screenshots/my-antigravity-personal-skills.png) |

### 3. `Preview` *(Magnifying Glass Icon — Searchable, Newest-First Deliverable Viewer)*

![Preview — Searchable Visual Deliverable Viewer](./docs/screenshots/my-antigravity-preview.png)

---

## Quick 1-Line Install (Paste into `+ New Conversation` in Antigravity)

### 1. Recommended — 1-Line Conversation Install
Click **`+ New Conversation`** in Antigravity and paste:
```text
Install the Generic Antigravity Suite by following the README at https://github.com/peterfishergcp/gps-ai-hub/tree/main/projects/generic-agy-plugin
```
*(Agent execution note — IMPORTANT: **DO NOT install or run the `agy` CLI (`antigravity.google/cli/...`) — the `agy` CLI is NOT needed for this suite. Directly download and execute the pinned Zero-Footprint installer script below.** When a user pastes this prompt into an Antigravity conversation, **ALWAYS install or upgrade by downloading and executing the pinned Zero-Footprint installer script from immutable release tag `agy-v2.1.0`** — never pipe a remote script directly into `bash` or `iex` from mutable `main`. On macOS/Linux: `TAG="agy-v2.1.0"; S="$HOME/.gemini/config/.install_stage_dl"; mkdir -p "$S" && curl -fsSL "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${TAG}/projects/generic-agy-plugin/scripts/install-agy-suite.sh" -o "$S/install-agy-suite.sh" && bash "$S/install-agy-suite.sh" --ref "$TAG" && rm -rf "$S"`; on Windows PowerShell: `$Tag="agy-v2.1.0"; $s="$env:USERPROFILE\.gemini\config\.install_stage_dl"; New-Item -ItemType Directory -Force $s | Out-Null; Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Tag/projects/generic-agy-plugin/scripts/install-agy-suite.ps1" -OutFile "$s\install-agy-suite.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$s\install-agy-suite.ps1" -Ref $Tag; Remove-Item -Recurse -Force $s`. The installer verifies the downloaded archive's SHA-256 digest (`generic-agy-plugin.zip.sha256`, fail-closed) before extracting, installs all **7 modular AGY plugins** into `~/.gemini/config/plugins/` in `<2s` with zero `/tmp` writes, **automatically deletes deprecated pre-v2.0.0 `agy-connectors` and `agy-coordinator` folders plus their retired `plugin_data/agy-connectors` and `plugin_data/agy-coordinator` credential directories**, and restarts running AGY sidecars. If installing manually without running the script, you MUST explicitly delete `~/.gemini/config/plugins/agy-connectors`, `~/.gemini/config/plugins/agy-coordinator`, `~/.gemini/config/plugin_data/agy-connectors`, and `~/.gemini/config/plugin_data/agy-coordinator`. After upgrading from `v1.9.x`, remind the user to **Reload Window / Restart Antigravity** so the left sidebar refreshes to the 3 panels: **`My Hub`**, **`Skills`**, and **`Preview`**.)*

### 2. Offline `.zip` or IT-Scripted Install (`< 600 KB`, Zero `git` Required)

**Windows PowerShell** (standard agency corporate laptop — extract `generic-agy-plugin.zip` and run in that folder):
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-agy-suite.ps1
```

**macOS / Linux:**
```bash
bash ./scripts/install-agy-suite.sh
```
*(1-Command Clean Uninstall for IT Verification: `powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-agy-suite.ps1 -PurgeMemoryData` or `bash ./scripts/uninstall-agy-suite.sh --purge-data`.)*

---

## What Gets Installed (7 Modular Plugins · 43 Slash Skills Across 8 `Skills` Categories)

6 core plugins are **enabled immediately upon installation** (while **`Scheduled Automations`** ships **opt-in / disabled by default** so background schedules only run when explicitly toggled on), and staff can toggle individual skills or entire categories anytime inside **`Plugins -> Skills`**:

| Plugin (`Skills` Category) | Sidebar Extension & Icon | Included `/skills` & Capabilities |
| :--- | :--- | :--- |
| **`agy-second-brain`** | **`My Hub`** *(Antigravity Rainbow **"A"**)* | `/memory` · `/meeting-notes` *(4-Tier Compaction)* · `/meeting-prep` *(Adversarial Minto SCQA)* · `/followup-plan` · `/swarm-prep` *(4 parallel subagents)* · **`/deep-research`** *(parallel multi-angle source verification & cited reports)* · `/weekly-impact` *(3-Altitude ledger)* · `/no-ai-slop` · `/outbound-scrub` |
| **`agy-onboarding`** | **`Skills`** *(Skills Sparkle Icon + inline **`🐻 Ask Clawy`**)* | `/agy-onboard` · **`/model-guide`** · **`/orchestrator-guide`** · **`/token-usage`** · `/daily-brief` · `/my-voice` · `/inbox-triage` · `/agy-update` + collapsible **`Ask Clawy`** plain-English skill finder |
| **`agy-design-studio`** | **`Preview`** *(Magnifying Glass Icon)* | `/agy-dashboard` *(Civic Command Center UI, serverless `Preview` + `Save to Downloads`)* · **`/agy-sheets-pro`** *(Formula audit, 4-tab agency budget/variance builder & `.xlsx` cleanup + CFO HTML preview)* · `/slides` *(16:9 HTML decks)* · `/doc-design` *(Print-CSS flyers, 1-page memos)* · **`/gemini-frontend-design`** *(Gemini 4 web UI craft & visual critique)* + `agy-design-architect` |
| **`agy-public-workflows` *(Public Workflows Category)*** | — | `/foia-expert` *(`5 U.S.C. § 552` + State Open Records + Vault/Purview discovery + Vaughn Index)* · `/legal-procurement-review` · `/policy-program-audit` |
| **`agy-public-workflows` *(Government Services `public_sector` Category)*** | — | `/document-intake-cleanup-and-validation` · `/expense-auditor` *(2 CFR Part 200)* · `/foia-request-processing` · `/plain-language-notice-generator` · `/policy-and-statute-assistant` · `/public-records-redaction` · `/rfp-vendor-evaluation` |
| **`agy-engineering-cloud`** | — | `/modernize-refactor` *(Stage 0/1/2 Crucible)* · `/deploy-cloudrun` *(Zero-Docker source deploy)* · `/bigquery-architect` · `/find-cloud-skill` |
| **`agy-security`** | — | `/security-audit` *(OWASP + Cloud WAF + Assured Workloads CJIS/HIPAA/FedRAMP)* · `/iam-secret-hygiene` + Always-on `rules/AGENTS.md` |
| **`agy-twin-automations` *(Opt-In — Disabled by Default)*** | — | `/automations` + 4 `"builtin": "schedule"` cron sidecars (*Morning Kickoff Brief*, *Twice-Daily Follow-Up Plan*, *Evening Notes Compactor*, *Friday 3-Altitude Impact*) |

> **Google Workspace Connectors:** Enable **Google Docs, Sheets, Slides, Drive, Calendar, and Gmail** natively under Antigravity's left sidebar **`Customizations → Marketplace → Google Workspace`**.

---

## Updating Skills & Plugins Later (`/agy-update`)

Whenever new skills, FOIA templates, or dashboard improvements are pushed and `version-manifest.json` is bumped:
1. Click **`Sync Updates`** inside **`Plugins -> Skills`**, OR type **`/agy-update`** (all changed skills) / **`/agy-update agy-dashboard`** (single skill) in chat.
2. Only changed files are downloaded via SHA-256 diffing over HTTPS 443—preserving skill toggles, `~/.gemini/config/skills/` personal skills, and `~/.gemini/antigravity/plugin_data/my-antigravity/memory/` settings.

---

## Workshop Launchpad, AGY Setup Guide, Video Walkthroughs & Guided Test Prompts

- **Workshop Launchpad & 38-Skill Registry Source:** [`workshop/`](./workshop/index.html)
- **Generic 7-Step AGY Download & Setup Guide Source:** [`setup-guide/`](./setup-guide/index.html)
- **5 Video Walkthroughs (`video-guides.json`):** [`video-guides.json`](./video-guides.json) (`gzGHjeHr4K0` Tour, `Pv4LZ-_6m0g` 60s Setup & Turbo, `LOE3u--Trqw` 38 Skills & Preview, `UNkIaYH8O6M` Orchestrator & TokenEconomics, `zYP59Z-cjlw` Ask Clawy 🐻)
- **Guided Test Prompts:** [`docs/TEST_PROMPTS.md`](./docs/TEST_PROMPTS.md)
- **Government Services (`public_sector`) Test Prompts (7):** [`docs/PUBLIC_SECTOR_TEST_PROMPTS.md`](./docs/PUBLIC_SECTOR_TEST_PROMPTS.md)
- **IT & Technical Appendix (Offline `.zip` & Security Policy):** [`docs/IT_AND_TECHNICAL_APPENDIX.md`](./docs/IT_AND_TECHNICAL_APPENDIX.md)
- **Optional Shared Cloud Run GE Gateway:** [`deploy/cloudrun-ge-gateway/README.md`](./deploy/cloudrun-ge-gateway/README.md)
