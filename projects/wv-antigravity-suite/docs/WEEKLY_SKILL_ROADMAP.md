# West Virginia Antigravity Suite - Weekly Skills Drop Roadmap

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Baseline:** `wv-v2.3.12` (**42 skills** across 7 plugins)  
**Auto-Delivery Schedule:** Every **Monday at 8:00 AM Eastern (`America/New_York`)** via `/refresh-skills-automation` and `/wv-update`  
**First Scheduled Drop:** **Monday, December 7, 2026** (`wv-v2.4.0` - `wv-sheets-pro`)

## 1. How Weekly Skills Drops Work

- **Automatic Monday sync:** Staff who have enabled `/refresh-skills-automation` receive updates automatically every **Monday at 8:00 AM Eastern (`CRON_TZ=America/New_York 0 8 * * 1`)**. Anyone can also pull updates anytime by typing `/wv-update` (incremental SHA-256 sync, <2 seconds, zero git required).
- **Safe & non-destructive:** Updates refresh only changed or newly added skills while preserving personal skills, skill toggles, and local memory inside `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`.
- **Release cut-off:** New releases are validated, tested, and tagged by **Friday 4:00 PM ET** so Monday's automated refresh always pulls a verified build.
- **Anti-bloat guardrail:** The suite targets a soft cap of **48 - 50 core skills** by shipping **1 brand-new skill per month** inside a 4-week rotating cadence, rather than adding 52 overlapping skills a year.

```mermaid
flowchart LR
    A["Weekly Intake (Agency Feedback + Google Releases)"] --> B["Friday Build (Draft Skill or Upgrade)"]
    B --> C["Verify Security & Zero-Footprint Gates"]
    C --> D["Tag Release (by Fri 4 PM ET)"]
    D --> E["Mon 8 AM ET Auto-Sync (/wv-update SHA-256)"]
    E --> F["3-Bullet Spotlight Post (WV Teams / Newsletter)"]
    F --> A
```

### 4-Week Rotating Drop Pattern

| Week of Month | Drop Type | Semver Bump | Adds Skill Count? | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Week 1** | **New Skill Drop** | Minor (`2.X.0`) | **+1** | Ship 1 high-demand, Google-native / Workspace-ready skill from the backlog. |
| **Week 2** | **Platform Launch Upgrade** | Patch (`2.X.1`) | 0 | Refresh 1 existing skill to support new Google Cloud, Gemini, or Workspace capabilities. |
| **Week 3** | **WV Agency Spotlight & Recipe** | Patch (`2.X.2`) | 0 | Add 1 practical prompt recipe to `docs/TEST_PROMPTS.md` (Finance, Grants, Legal, HR, IT). |
| **Week 4** | **Polish, Bugfix & Prune** | Patch (`2.X.3`) | 0 or -1 | Address top workshop/office-hours feedback and consolidate any overlapping skill triggers. |

## 2. Pilot Drop #1: `wv-sheets-pro` (`wv-v2.4.0` - Mon, Dec 7, 2026)

- **Plugin:** `wv-design-studio` (alongside `doc-design`, `slides`, and `wv-dashboard`)
- **What it does:** Audits `.xlsx` / `.csv` / Google Sheets workbooks for broken formulas and hidden hardcoded values, builds structured multi-tab agency budget and variance models in official West Virginia brand colors (`#053254` Navy, `#D5A245` Gold, `#C1452C` Rust), normalizes messy exports into Google Sheets, and generates a plain-English CFO/budget summary.
- **Safety defaults:** Non-destructive (writes a new `_audited` / `_cleaned` copy rather than overwriting source workbooks), never fabricates missing figures, and runs cleanly on locked-down corporate laptops.
- **Triggers:** `/wv-sheets-pro`, `"audit this spreadsheet"`, `"clean up this Excel file"`, `"check these formulas"`, `"build a budget spreadsheet"`.

## 3. Rolling 6-Month Drop Backlog

*(Planned releases run Mondays at 8:00 AM `America/New_York`. Dates and priorities adapt based on West Virginia agency feedback.)*

| Cycle | Mon Release | Type | Skill / Item | Plugin | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M1-W1** | **2026-12-07** | New (`2.4.0`) | **`wv-sheets-pro`** - `.xlsx` & Google Sheets budget builder + formula auditor | `wv-design-studio` | `IN PROGRESS` |
| **M1-W2** | 2026-12-14 | Upgrade (`2.4.1`) | **`slides`** - Google Slides / `.pptx` handoff + speaker notes polish | `wv-design-studio` | `PLANNED` |
| **M1-W3** | 2026-12-21 | Spotlight (`2.4.2`) | **Grants & Finance Recipe** - Chaining `wv-sheets-pro` -> `expense-auditor` -> `doc-design` | `docs/` | `PLANNED` |
| **M1-W4** | 2026-12-28 | Polish (`2.4.3`) | **Corporate Laptop / Connector Usability Fixes** + prompt polish | `wv-onboarding` | `PLANNED` |
| **M2-W1** | **2027-01-04** | New (`2.5.0`) | **`wv-skill-builder`** - Guided wizard for agency champions to author & test portable `SKILL.md` skills | `wv-onboarding` | `PLANNED` |
| **M2-W2** | 2027-01-11 | Upgrade (`2.5.1`) | **`model-guide` + `orchestrator-guide`** - Refresh for latest Gemini & Workspace updates | `wv-onboarding` | `PLANNED` |
| **M2-W3** | 2027-01-18 | Spotlight (`2.5.2`) | **FOIA & Legal Recipe** - `foia-request-processing` -> `public-records-redaction` -> `foia-expert` | `docs/` | `PLANNED` |
| **M2-W4** | 2027-01-25 | Polish (`2.5.3`) | **Skill Overlap & Trigger Hygiene Audit** (keep core suite <= 50 skills) | All | `PLANNED` |
| **M3-W1** | **2027-02-01** | New (`2.6.0`) | **`wv-doc-coauthor`** - 3-stage guided co-authoring in Google Docs (fiscal notes, RFPs, policy) | `wv-second-brain` | `PLANNED` |
| **M4-W1** | **2027-03-01** | New (`2.7.0`) | **`wv-pdf-toolkit`** - Scanned PDF vision extraction, fillable forms & Section 508 checklist | `wv-state-workflows` | `PLANNED` |
| **M5-W1** | **2027-04-05** | New (`2.8.0`) | **`wv-docs-bridge`** - `.docx` <-> Google Docs conversion preserving redlines, tables & WV letterhead | `wv-design-studio` | `PLANNED` |
| **M6-W1** | **2027-05-03** | Upgrade or New | **`wv-verify-check`** *(or fold into `outbound-scrub`)* - Pre-send citation & assumption check | `wv-second-brain` | `PLANNED` |
| **Optional Dev Pack** | TBD | Optional | **`wv-mcp-builder`** (Cloud Run Streamable HTTP MCP + IAP) & **`wv-webapp-testing`** (WCAG 2.1 AA smoke checks) | `wv-engineering-cloud` | `PARKING LOT` |

## 4. Monday Spotlight Template (For Agency Champions)

```markdown
**WV Antigravity Weekly Skills Drop - v2.X.Y (Monday, YYYY-MM-DD)**
If you have the weekly auto-refresh enabled (`/refresh-skills-automation`), this update arrived automatically at 8:00 AM ET. Otherwise, just type `/wv-update` in Antigravity (takes <2 seconds; keeps all your personal skills and memory intact).

- **What's new:** [Skill or upgrade name] - [1-sentence plain-English benefit].
- **Who it helps most:** [e.g., Finance, Grants, Legal, HR, IT].
- **Try it in 60 seconds:** `[Exact copy-paste starter prompt]`
```

## 5. Release History

| Date (Mon ET) | Tag | Skill Count | Drop Type | Summary |
| :--- | :--- | ---: | :--- | :--- |
| 2026-12-03 | `wv-v2.3.12` | 42 | Baseline | Live baseline suite with standardized Apache 2.0 disclaimers across all READMEs. |
| 2026-12-07 *(target)* | `wv-v2.4.0` | 43 | New Skill | Pilot drop: `wv-sheets-pro` (`wv-design-studio`). |
