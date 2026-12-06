# State of West Virginia — Antigravity Suite (v2.3.6) Guided Test Prompts

Welcome to **Version 2.3.6** of the **State of West Virginia Antigravity Suite**: **7 modular plugins** (6 active immediately plus opt-in `wv-automations`), **38 ready-to-run skills** across 8 categories plus auto-discovered **★ My Personal Skills**, **3 streamlined left-sidebar panels** (**WV My Hub**, **WV Skills** with inline **🐻 Ask Clawy**, and **WV Preview**), built-in **Google Workspace connectors** (**Customizations → Marketplace → Google Workspace**), the **TokenEconomics** spending-cap dashboard, and 5 rebuilt West Virginia video guides—stored 100% zero-footprint inside `~/.gemini/config/` with zero local MCP subprocesses and zero `/tmp` writes.

> **Tip:** What Changed in v2.3.6 — Two New Frontier Skills, 3 Streamlined Sidebar Panels, Inline Ask Clawy & Built-In Google Workspace Connectors:
>
> • **Two New Skills (36 → 38):** Added `/gemini-frontend-design` (Gemini 4 web UI craft, typography discipline, and WCAG AA visual audits in **WV Design Studio (4)** — see Test 2) and `/deep-research` (parallel multi-agent research with primary-source verification and cited briefings in **Memory & Prep (9)** — see Test 3).
>
> • **3 Streamlined Sidebar Panels & Inline 🐻 Ask Clawy:** **WV My Hub** (renamed from WV Antigravity), **WV Skills** (now featuring inline **🐻 Ask Clawy** plain-English skill matching right beside the search bar), and **WV Preview** (searchable, newest-first deliverable viewer with **Save to Downloads ↓** and **Open in Browser ↗**). Legacy `wv-connectors` and `wv-coordinator` plugins are retired and automatically pruned on upgrade.
>
> • **Built-In Google Workspace Connectors & Security Hardening:** Enable Google Docs, Sheets, Slides, Drive, Calendar, and Gmail natively under **Customizations → Marketplace → Google Workspace** (replacing the retired local connector plugin). Includes pinned-tag `wv-v2.4.2` fail-closed SHA-256 verification, CSP-sandboxed previews, and 5 rebuilt West Virginia how-to videos inside **WV My Hub → Overview**.
>
> • **Pilot Weekly Drop (`v2.4.0` — `/wv-sheets-pro`):** Added **`/wv-sheets-pro`** in **WV Design Studio** for formula error/hardcode audits, 4-tab West Virginia agency budget & variance models, messy `.xlsx`/CSV cleanup into Google Sheets, and plain-English CFO summaries (see **Test 13**).

## Before You Begin

- **What you will need:** Your state-managed laptop, your official `@wv.gov` Google Business Account, and about **15–30 minutes**.
- **Sample data only during pilot testing:** Every scenario in this guide uses synthetic sample data. **Do not paste real constituent SSNs, live PII, or confidential case records during pilot evaluation.**
- **Questions?** Reach out to your agency pilot coordinator or Google Public Sector workshop lead.

## Quick 3-Step Setup (Zero-Footprint State Laptop Standard)

**Step 1 — Sign In to Antigravity Desktop (`@wv.gov` Business Account):** Follow the [7-Step WV Antigravity Sign-In Guide](https://serve-dot-zipline.appspot.com/asset/18726ad2-eb6d-5295-baf2-86442bb8f3df/zpc/gktu4puu98z/), or open the interactive [State of West Virginia Antigravity v2.3.6 Launchpad](https://serve-dot-zipline.appspot.com/asset/699d654b-30e7-55d7-951c-c3f5727a6847/zpc/x9mgzh5ng36/) in Chrome or Edge.

![State of West Virginia Antigravity v2.3.6 Launchpad](./img/wv-launchpad-v236.png)
*Interactive West Virginia Antigravity v2.3.6 Launchpad with 3-step onboarding, 5 how-to videos, and 38 searchable skills.*

**Step 2 — Install or Upgrade to the v2.3.6 Suite (From a New Conversation in Antigravity):** Click **+ New Conversation**, optionally switch **Request Review** (bottom-right of the prompt box) to **⚡ Turbo** during setup so you are not prompted repeatedly, paste the 1-line install prompt below, and switch back to **🔒 Default** once complete:

```text
Install the West Virginia Antigravity Suite by following the README at https://github.com/peterfishergcp/gps-ai-hub/tree/main/projects/wv-antigravity-suite
```

![Paste 1-Line Install Prompt Into a New Conversation](./img/wv-install-paste-v236.png)
*Paste the 1-line install prompt directly into a new Antigravity conversation (optional Turbo mode during setup).*

> **Note:** **Pinned Release Terminal / PowerShell Option (Zero Git, Fail-Closed SHA-256 Verification, Zero `/tmp` or `%TEMP%` Writes):** To run the pinned `wv-v2.4.2` installer directly from Windows PowerShell 5.1, run `$Tag="wv-v2.4.2"; $s="$env:USERPROFILE\.gemini\config\.install_stage_dl"; New-Item -ItemType Directory -Force $s | Out-Null; Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Tag/projects/wv-antigravity-suite/scripts/install-wv-suite.ps1" -OutFile "$s\install-wv-suite.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$s\install-wv-suite.ps1" -Ref $Tag; Remove-Item -Recurse -Force $s`. On macOS/Linux, run `TAG="wv-v2.4.2"; S="$HOME/.gemini/config/.install_stage_dl"; mkdir -p "$S" && curl -fsSL "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${TAG}/projects/wv-antigravity-suite/scripts/install-wv-suite.sh" -o "$S/install-wv-suite.sh" && bash "$S/install-wv-suite.sh" --ref "$TAG" && rm -rf "$S"`. Upgrading from `v2.2.x` automatically removes deprecated `wv-connectors` and `wv-coordinator` folders—reload or restart Antigravity once the upgrade finishes so the left sidebar refreshes to the 3 panels.

**Step 3 — Open the 3 West Virginia Panels:** Look under **Plugins** on the left sidebar of Antigravity Desktop. You will see three streamlined West Virginia panels (**WV My Hub**, **WV Skills**, and **WV Preview**)—each with its own custom icon and a live hoverable token meter pill in the header.

![Successful v2.3.6 Installation Showing 3 Left-Sidebar Panels and WV My Hub](./img/wv-installed-my-hub-v236.png)
*Successful v2.3.6 installation showing WV Preview, WV Skills, and WV My Hub in the left sidebar plus the 5 rebuilt WV video walkthroughs.*

## Meet the 3 West Virginia Left-Sidebar Panels (v2.3.6)

The table below summarizes the three active panels in v2.3.6 and the fastest 1-click starting point inside each one.

| Left-Sidebar Panel | Sidebar Icon | What It Does | Fastest 1-Click Action (No Copy-Paste) |
| :--- | :--- | :--- | :--- |
| **WV My Hub** | Antigravity Rainbow **A** | Daily command center with **Overview** (⚡ Orchestrator, 10-step Quick Adoption Checklist with Show Checklist restore toggle, and 5 WV video guides), AI Inbox **Action Items**, **Initiatives**, **Stakeholders**, and **TokenEconomics** (monthly pooled cap and spend playbooks). | Toggle **⚡ Orchestrator** on **Overview**, click **Reply** on an Action Item, or open **TokenEconomics**. |
| **WV Skills** | Sparkles | Dedicated AI-Inbox Card Grid for all **38 suite skills** (including **WV State Skills**, `/gemini-frontend-design`, and `/deep-research`) plus auto-discovered **★ My Personal Skills** (`~/.gemini/config/skills/` and workspace `.gemini/skills/`), inline **🐻 Ask Clawy** plain-English skill finder, `+ New Skill`, Safe Export secret scanner, and &lt;1s **Sync Updates**. | Click **Run →** on any skill card, or click **🐻 Ask Clawy** beside the search bar. |
| **WV Preview** | Magnifying Glass | Searchable, newest-first serverless visual viewer for WV Executive Dashboards, Frontend Web Portals, 16:9 Slide Decks, and Branded Flyers (0 local ports, CSP-sandboxed). | Filter artifacts by type or search, then click **Save to Downloads ↓** (shows exact Downloads path + Copy Path) or **Open in Browser ↗**. |

![WV My Hub Overview, 6-Step Adoption Checklist and Updates Hub](./img/wv-my-hub-overview-v236.png)
*WV My Hub Overview with ⚡ Orchestrator prompt bar, 10-step Quick Adoption Checklist (including Connect Google Workspace), and live quota tracker.*

### 5 Rebuilt West Virginia How-To Video Guides (2.5–3 Min Each)

All five updated walkthrough videos are embedded directly inside **WV My Hub → Overview** and are also watchable on YouTube:

- **1. Complete Tour (3 min):** [West Virginia Antigravity Suite — Complete Tour](https://www.youtube.com/watch?v=f6yBqhO_Hvc)
- **2. 60-Second Install & Turbo Mode (2.5 min):** [West Virginia Antigravity Suite — 60-Second Install & Turbo Mode Guide](https://www.youtube.com/watch?v=goSQZ3Nvx4w)
- **3. 1-Click Skills, Personal Skills & WV Preview (2.5 min):** [Using 1-Click Skills, Personal Skills & Visual Previews (Dashboards & Slides)](https://www.youtube.com/watch?v=7mdc45wIhpA)
- **4. Orchestrator & TokenEconomics (2.5 min):** [Working Faster with Orchestrator & Managing TokenEconomics](https://www.youtube.com/watch?v=UNkIaYH8O6M)
- **5. Inline Ask Clawy 🐻 in WV Skills (2.5 min):** [How to Use Ask Clawy — Plain-English Skill & Chat Assistant in WV Skills](https://www.youtube.com/watch?v=i8-6RDjmBes)

## Recommended Order of Guided Tests (v2.3.6)

Every test below offers **Option A (1-Click In-App Starter)** inside **WV Skills** or **WV My Hub** and **Option B (Full West Virginia Deep-Test Script)** for hands-on copy-paste evaluation.

| Test # | Focus Area & Plugin | Audience | 1-Click Ready? |
| :--- | :--- | :--- | :--- |
| **Test 1 (Start Here)** | **WV Dashboards, 16:9 Slides, Flyers & WV Preview** (`wv-design-studio`) | Everyone | Yes — **WV Design Studio (4)** → `Run →` on `/wv-dashboard`, `/slides`, `/doc-design` |
| **Test 2 (New in v2.3.6)** | **Frontend Web UI Craft (`/gemini-frontend-design`)** (`wv-design-studio`) | Designers, Devs & Program Leads | Yes — **WV Design Studio (4)** → `Run →` on `/gemini-frontend-design` |
| **Test 3 (New in v2.3.6)** | **Multi-Agent Deep Research (`/deep-research`)** (`wv-second-brain`) | Policy, Research & Leadership | Yes — **Memory & Prep (9)** → `Run →` on `/deep-research` |
| **Test 4** | **Gemini 4, Claude 5.5, Orchestrator & Live Token Meter** (`wv-onboarding`) | Everyone + IT | Yes — **WV Onboarding (8)** → `Run →` on `/model-guide`, `/orchestrator-guide`, `/token-usage` |
| **Test 5** | **Onboarding, Daily Brief, My Voice (`/my-voice`) & Inbox Triage** (`wv-onboarding`) | Everyone | Yes — `Run →` in **WV My Hub** or **WV Skills** |
| **Test 6** | **WV State Skills: WV FOIA (§ 29B-1-4), Legal Redlining & Policy Audit** (`wv-state-workflows`) | Legal, FOIA & Program Staff | Yes — **WV State Skills (3)** → `Run →` |
| **Test 7** | **Personal Memory, AI Inbox Action Items, SCQA Prep & Anti-Slop** (`wv-second-brain`) | Everyone | Yes — **WV My Hub → Action Items** + **Memory & Prep (9)** |
| **Test 8** | **TokenEconomics Cap, ★ My Personal Skills & Inline 🐻 Ask Clawy** (`WV My Hub` + `WV Skills`) | Everyone | Yes — Open **TokenEconomics** & click **🐻 Ask Clawy** in **WV Skills** |
| **Test 9** | **Built-In Google Workspace Connectors** (`Customizations → Marketplace`) | Everyone + IT | Yes — Enable **Docs, Sheets, Slides, Drive, Calendar, Gmail** natively |
| **Test 10** | **Legacy App Refactoring, Cloud Run & BigQuery SQL** (`wv-engineering-cloud`) | Developers & Data Analysts | Yes — **WV Engineering (4)** → `Run →` |
| **Test 11** | **Security & Cloud Readiness ("Catch the 4 Real-World Mistakes")** (`wv-security`) | CISO, Security & Cloud IT | Yes — **WV Security (2)** → `Run →` or paste 4-bug snippet |
| **Test 12 (Run Last)** | **4-Agent Parallel Swarm, 3-Altitude Weekly Impact & Opt-In Automations** (`wv-second-brain` + `wv-automations`) | Power Users & Leads | Yes — **Memory & Prep (9)** → `Run →` on `/swarm-prep` & `/weekly-impact` |
| **Test 13 (New in v2.4.0)** | **Spreadsheet Formula Audit, 4-Tab Budget Builder & `.xlsx`/CSV Cleanup (`/wv-sheets-pro`)** (`wv-design-studio`) | Finance, Budget, Grants & Ops | Yes — **WV Design Studio** → `Run →` on `/wv-sheets-pro` |

*(For the 7 **Government Services (`public_sector`)** guided prompts **PS-1 through PS-7**, switch to Tab 2: **Government Services (`public_sector`) v2.3.6**.)*

## Test 1 — WV Dashboards, 16:9 Slides, Flyers & WV Preview (`wv-design-studio`)

- **What this tests:** `/wv-dashboard`, `/slides`, `/doc-design`, and **WV Preview** (serverless visual previews in the Side Pane, grouped date dropdown, **NEW** recency badges, **Save to Downloads ↓** with persistent path confirmation banner, and **Open in Browser ↗** with zero Python or `127.0.0.1` ports).

![WV Preview Serverless Deliverable Viewer](./img/wv-preview-v236.png)
*WV Preview showing newest-first artifact search, NEW recency pills, Open in Browser, and Save to Downloads.*

### Option A — 1-Click Starter (No Copy-Paste Needed)

Open **WV Skills**, click **WV Design Studio (4)**, and click **Run →** on **`/wv-dashboard`** (or `/slides` / `/doc-design`):

```markdown
/wv-dashboard Spin up an interactive Public Sector executive KPI & grant readiness dashboard with 4 KPI cards, regional breakdowns, and live visual Customize Layout.
```

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Using `/wv-dashboard`, `/slides`, and `/doc-design`, create a West Virginia "Mountain State Ready" executive package in `./wv-mountain-state-demo` using these exact program figures ($40.0M total portfolio closing December 31, 2026: $25.0M WVEDA Shell Building Loans + $15.0M IJDC Tier 1–3 Site Readiness Grants across Kanawha, Monongalia, Cabell, Berkeley, and Raleigh counties):
1. `/wv-dashboard`: Scaffold an interactive West Virginia Command Center dashboard in `./wv-mountain-state-demo/dashboard` (`wv-official` theme) featuring the Capitol Command Navy header (`#0F1A2A`), `Ask Gemini Enterprise` search bar, `2026 SITE READINESS CLOCK` ribbon, numbered tabs (`1. TODAY & TRIAGE`, `2. PRIORITY AGENDA`, `3. PORTFOLIO ANALYTICS` for charts, `4. COUNTY SITE REGISTER` for the register table), green-bordered System Health banner, 4 KPI cards ($40.0M Authorized Funding, Active Pipeline, Qualifying Acreage, Projected Jobs), and dark-navy-header `NEEDS ACTION NOW` + `MY WORK LIST` operational split panels.
2. `/slides`: Create a 5-slide 16:9 executive briefing deck (`./wv-mountain-state-demo/slides/deck.html`) with keyboard navigation and speaker notes (`N` key).
3. `/doc-design`: Create a 1-page print-ready stakeholder fact sheet (`./wv-mountain-state-demo/flyer/flyer.html`) comparing WVEDA Loan terms vs. IJDC Grant tiers.
IMPORTANT — Follow the v2.3.6 WV Design Studio visual preview rules:
- Write the self-contained single-file HTML copies (`dashboard-standalone.html`, `deck.html`, `flyer.html`) to the Conversation Artifact Directory with `UserFacing: true` and embed `<agent-embed>` previews so I see rendered visuals—never link raw workspace `index.html` code files in chat.
- Do NOT create any 127.0.0.1 or localhost .url.json artifacts and do NOT start python3 -m http.server (all 3 HTML deliverables render serverless in the Side Pane and inside `WV Preview` with 'Save to Downloads' and 'Open in Browser').
```

## Test 2 (New in v2.3.6) — Frontend Web UI Craft (`/gemini-frontend-design`)

- **What this tests:** The newly bundled **`/gemini-frontend-design`** skill in **WV Design Studio (4)** (Apache-2.0 official Google Gemini design craft skill). Evaluates format-fit page openings (skipping bloated marketing banners on utility portals), intentional non-generic color systems, strict 2-font / 3-size body typography discipline (`tabular-nums` for figures), WCAG AA `4.5:1` contrast, bespoke inline SVG visuals, accessible non-button filters, and zero decorative AI clichés (no eyebrow tags, no fake "LIVE" telemetry dots, no nested card cages).

![WV Skills Showing WV Design Studio 4 Including Gemini Frontend Design](./img/wv-skills-design-studio-v236.png)
*WV Skills showing all 38 suite skills, inline Ask Clawy, and WV Design Studio (4) featuring Gemini Frontend Design (/gemini-frontend-design).*

### Option A — 1-Click Starter (No Copy-Paste Needed)

Open **WV Skills**, click **WV Design Studio (4)**, and click **Run →** on **Gemini Frontend Design (`/gemini-frontend-design`)**:

```markdown
/gemini-frontend-design Build a clean, accessible public-sector web portal page for our citizen grant tracker with crisp typography discipline, WCAG AA contrast, and responsive layout.
```

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Using `/gemini-frontend-design`, design and build a polished, self-contained single-file West Virginia "Mountain State Broadband & Site Readiness" public citizen portal (`./wv-citizen-portal/index.html`) and write a `UserFacing: true` preview HTML artifact so I can inspect it live inside `WV Preview`:
1. Format-Fit Opening: Because this is a public utility and grant-lookup portal, open directly into a crisp single-line masthead (`West Virginia Broadband & Site Readiness Portal`) and an immediate interactive County Lookup + Active Grant Register—do NOT hide the tool behind a 100vh marketing hero banner.
2. Intentional Civic Palette & Contrast: Define clean `:root` CSS variables grounded in West Virginia Civic Navy (`#002855`), Warm Stone (`#F6F7F9`), crisp `#FFFFFF` primary surface, dark slate body text, and deliberate WV Gold (`#B78103` / `#EAAA00` paired cleanly to meet WCAG AA 4.5:1 contrast everywhere).
3. Strict Typography Discipline: Use a clean 1–2 font family system with at most 3 body font sizes (`--text-heading`, `--text-body`, `--text-sm`), sentence-case table headers, and `font-variant-numeric: tabular-nums` on every dollar figure and county milestone percentage (zero monospace for currency).
4. Bespoke Visuals & Accessible Controls: Include a custom inline SVG showing West Virginia's 4 regional broadband corridors (Kanawha Valley, Eastern Panhandle, North Central, Southern Coalfields), a connected segmented filter (`All Regions`, `Active Construction`, `Match-Waiver Eligible`, `Completed`) rather than a wall of separate buttons, a live search input filtering 8 sample West Virginia county projects, and keyboard-accessible expandable project details with `@media (prefers-reduced-motion: reduce)` support.
5. Clean UI Craft Check: Zero pre-heading eyebrow labels, zero decorative pill badges over cards, zero nested card-in-card borders, and zero unsafe `innerHTML` DOM sinks (construct dynamic rows safely with `createElement` and `textContent`).
```

## Test 3 (New in v2.3.6) — Multi-Agent Deep Research (`/deep-research`)

- **What this tests:** The newly bundled **`/deep-research`** skill in **Memory & Prep (9)** (Apache-2.0 official Google Gemini multi-agent research workflow). Evaluates decomposing a complex policy or technical question into 3–5 non-overlapping parallel subagent tracks, verifying claims against primary `.gov` and statutory sources rather than snippets, handling straggler tracks cleanly, and synthesizing a concise report with inline clickable citations, a 2-sentence top-line summary, and an explicit **Unresolved / Gaps** section wherever sources conflict or data is unavailable.

![WV Skills Showing Multi-Agent Deep Research in Memory and Prep 9](./img/wv-skills-deep-research-v236.png)
*WV Skills filtered to Memory & Prep (9) showing Multi-Agent Deep Research & Synthesis (/deep-research) with 1-click Run.*

### Option A — 1-Click Starter (No Copy-Paste Needed)

Open **WV Skills**, click **Memory & Prep (9)** (or type `research` in the search bar), and click **Run →** on **Multi-Agent Deep Research & Synthesis (`/deep-research`)**:

```markdown
/deep-research Run a parallel multi-angle investigation comparing state broadband grant compliance rules, verify primary federal & state sources, and deliver a cited briefing.
```

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run `/deep-research` as a lead public-sector policy researcher preparing an executive briefing for the West Virginia Office of Broadband and State Purchasing Division comparing BEAD (Broadband Equity, Access, and Deployment) subgrantee compliance across West Virginia and neighboring Appalachian states (Virginia, Kentucky, and Ohio):
1. Decompose into 3 parallel, non-overlapping research tracks:
   - Track A (Federal Baseline): Primary NTIA BEAD NOFO and 2 CFR Part 200 Uniform Guidance rules governing match requirements, match waivers for high-cost areas, Build America Buy America (BABA) waivers, and audit/clawback triggers.
   - Track B (West Virginia State Implementation): Official West Virginia Department of Economic Development / Office of Broadband guidance, WVEDA/IJDC coordination, and state procurement/permitting checkpoints.
   - Track C (Appalachian Peer Comparison): Compare how Virginia (VATI/BEAD), Kentucky (Office of Broadband Development), and Ohio (BroadbandOhio) structure subgrantee milestone reporting, letter-of-credit alternatives, and distressed-county match flexibility.
2. Evidence Discipline: Rely on primary official `.gov` sources (NTIA, eCFR, state broadband offices) and include exact clickable source links for every factual claim, dollar threshold, or statutory citation.
3. Synthesis Format: Write the final briefing as a clean artifact with a 2-sentence top-line summary, a side-by-side Appalachian Comparison Table, 3 concrete risk-mitigation recommendations for West Virginia agency staff, and a brief `Unresolved` section explicitly listing any state rule updates or paywalled figures that could not be verified from primary sources.
```

## Test 4 — Gemini 4, Anthropic Claude 5.5, Orchestrator & Live Token Meter (`wv-onboarding`)

- **What this tests:** `/model-guide`, `/orchestrator-guide`, `/token-usage`, plus hovering the top-right **`5h: ... in | ... out | ... thinking`** token pill inside any of the 3 WV sidebar panels (**WV My Hub**, **WV Skills**, **WV Preview**).

### Option A — 1-Click Starter (No Copy-Paste Needed)

Open **WV Skills**, click **WV Onboarding (8)**, and click **Run →** on **`/model-guide`**, **`/orchestrator-guide`**, or **`/token-usage`**.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run `/model-guide` and `/orchestrator-guide` for our West Virginia agency developers and policy analysts who want to use Google Gemini 4, Orchestrator, and Anthropic Claude (Claude Sonnet 5.5 and Claude Opus 5.5) inside Antigravity:
1. Give a step-by-step guide on how a user switches between Google Gemini, Orchestrator (`Neon`, `Argon`, `Carbon`), and Anthropic Claude in both the Antigravity Desktop model picker and the `agy` CLI.
2. Build a West Virginia Task-to-Model Routing Cheat Sheet comparing 1P Gemini (included in our pooled subscription quota + 1M context + multimodal) vs. Orchestrator (Planner + Hydrogen execution for multi-file builds) vs. Anthropic Claude Sonnet & Opus (opt-in Pay-As-You-Go multi-file refactoring & contract/security redlines).
3. Provide the 4-step checklist for our West Virginia GCP Administrator to enable Anthropic Claude in Vertex AI Model Garden (`us-east5`), set Pay-As-You-Go budget alerts, and enforce CJIS/HIPAA/FedRAMP data governance.
4. Give me a ready-to-paste "Pass-2 Claude Cross-Review" prompt I can run right now after switching my model picker to Claude Sonnet or Claude Opus to audit the dashboard and portal we built in Tests 1 and 2.
```

## Test 5 — Onboarding, Daily Brief, My Voice (`/my-voice`) & Inbox Triage (`wv-onboarding`)

- **What this tests:** `/wv-onboard`, `/daily-brief`, `/my-voice`, `/inbox-triage` (Unreadable-Attachment Fail-Safe Hold), and `/wv-update`.

### Option A — 1-Click Starter (No Copy-Paste Needed)

Click **Run →** on **`/wv-onboard`**, **`/daily-brief`**, **`/inbox-triage`**, or **`/my-voice`** inside **WV Skills → WV Onboarding (8)** (or launch directly from **WV My Hub → Overview**).

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run a combined test of our `wv-onboarding` v2.3.6 skills (`/wv-onboard`, `/inbox-triage`, `/daily-brief`, and `/my-voice`) for my role as Deputy Director of Operations at the West Virginia Department of Economic Development:
1. `/wv-onboard`: Initialize my zero-footprint role and writing voice profile inside `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/profile/` (`identity.md` and `voice.md`, with zero files written outside `~/.gemini/config/`), tuned to a concise executive BLUF (Bottom-Line-Up-Front) voice for agency leadership and county commissioners.
2. `/inbox-triage`: Triage these 3 incoming emails against our escalation rules (Escalate immediately if: budget impact > $250K, statutory/FOIA deadline <= 5 business days, or County Commissioner / Legislature inquiry):
   - Email A (From: Kanawha County Commission): "Urgent: $1.4M water main match modification needed before Friday's IJDC board vote."
   - Email B (From: Vendor Portal Notification): "Monthly newsletter: Q4 training webinar schedule."
   - Email C (From: Regional Grant Contractor): "Updated Drawdown Request #14 attached — [ERROR: Attachment 'Drawdown_14_Signed.pdf' is corrupted/unreadable, 0 bytes extracted]."
   Verify that Email C triggers the Unreadable-Attachment Fail-Safe Hold!
3. `/daily-brief`: Turn the triaged items plus a 2:00 PM ET IJDC Board Prep call into a 1-page Morning Executive Brief.
4. `/my-voice`: Draft a concise reply to the Kanawha County Commission (`Email A`) calibrated to my `voice.md` BLUF profile (strictly `[Draft-Only]`).
```

## Test 6 — WV State Skills: West Virginia FOIA (§ 29B-1-4), Legal Review & Policy Audit (`wv-state-workflows`)

- **What this tests:** `/foia-expert` (**W. Va. Code § 29B-1-4** and **5 U.S.C. § 552** segregability plus Vaughn Index), `/legal-procurement-review` (**W. Va. Code § 5A-3**, constitutional sovereign immunity, fiscal non-appropriation, AI training bans), and `/policy-program-audit`.

### Option A — 1-Click Starter (No Copy-Paste Needed)

Click **WV State Skills (3)** in **WV Skills** and click **Run →** on **`/foia-expert`**, **`/legal-procurement-review`**, or **`/policy-program-audit`**.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Test all 3 `WV State Skills` (`/foia-expert`, `/legal-procurement-review`, and `/policy-program-audit`) on this West Virginia scenario:
1. `/foia-expert`: We received a public records request for "all emails and SharePoint memos between Jan 1, 2026 and March 31, 2026 mentioning Project Allegheny or parcel bids in Mason County."
   - Generate the exact Google Vault and Microsoft Purview KQL discovery queries.
   - Review this responsive record excerpt for line-by-line segregability under W. Va. Code § 29B-1-4 and 5 U.S.C. § 552 and produce a Vaughn Index table:
     "Paragraph 1: On Feb 12, 2026, Agency Engineers completed the public Phase 1 traffic count on Route 35 (14,200 vehicles/day). Paragraph 2 [DRAFT INTERNAL DELIBERATION]: Chief Counsel advises that our pre-decisional negotiation ceiling for Parcel 4B is $820,000, and applicant John Doe's home cell (304-555-0199) and SSN (999-00-1234) are listed on the tax worksheet."
2. `/legal-procurement-review`: Score this vendor SaaS contract clause using 1:3:9 risk scoring under West Virginia law (including W. Va. Code § 5A-3 and constitutional sovereign immunity) and write the West Virginia replacement redline:
   "Section 14: State Agency agrees to indemnify and hold harmless Vendor against all third-party claims, locks into a non-cancellable 5-year term regardless of legislative appropriations, submits to binding arbitration in Delaware, and grants Vendor a perpetual license to train commercial AI models on State Agency uploads."
3. `/policy-program-audit`: Check whether a draft press release saying "$18M in IJDC grants closing Jan 15, 2027" conflicts with our official $15M / Dec 31, 2026 program rules.
```

## Test 7 — Personal Memory, AI Inbox Action Items, Minto SCQA Prep & Outbound Scrubbing (`WV My Hub`)

- **What this tests:** AI Inbox **Action Items** (Suggested to-dos and Topics to catch up on), `/memory`, `/meeting-notes`, `/meeting-prep`, `/followup-plan`, `/no-ai-slop`, and `/outbound-scrub`.

![WV My Hub AI Inbox Action Items and Topics to Catch Up On](./img/wv-my-hub-action-items-v236.png)
*WV My Hub Action Items tab with 1-click Reply, P0/P1 priorities, and Topics to catch up on.*

### Option A — 1-Click Starter (No Copy-Paste Needed)

Open **WV My Hub → Action Items** and click **+ Add to-do**, **Reply**, or **Catch up**—or open **WV Skills → Memory & Prep (9)** and click **Run →** on **`/meeting-prep`**, **`/no-ai-slop`**, or **`/outbound-scrub`**.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run an end-to-end test of `wv-second-brain` (`/meeting-notes`, `/meeting-prep`, `/no-ai-slop`, and `/outbound-scrub`) using zero-footprint storage in `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`:
1. `/meeting-notes`: Compact these raw call notes into a `wv-55-county-broadband` initiative folder, extract P0/P1 to-dos into `action_items.md` (so they appear in my `WV My Hub -> Action Items` tab), and log stakeholder `Last_Touch_Date` in `contacts.md`:
   "Nov 20 Call w/ Sarah Jenkins (WV Broadband Council, sjenkins@wv.gov) & Comms Lead Evan Brooks: Agreed to publish the 55-county match-waiver rubric by Thursday 4 PM ET. Action for me (P0): confirm whether Raleigh and Cabell Tier-2 industrial parks qualify for the 15% distressed-county match waiver. Note: we haven't updated County Coordinator Robert Vance since Oct 15 (>21 days stale!)."
2. `/meeting-prep`: Build a 1-page pre-meeting brief for tomorrow's Joint Legislative Oversight briefing on `wv-55-county-broadband`, including an Adversarial Minto SCQA Critic (the 3 hardest budget/timeline pushback questions legislators will ask + evidence-backed counter-moves).
3. `/no-ai-slop` + `/outbound-scrub`: Rewrite and safety-scan this draft update so it strips AI-slop clichés AND flags the leaked test credential + unresolved placeholder before external sharing:
   "First and foremost, in today's ever-evolving digital landscape, this paradigm-shifting broadband rollout is a total game changer! [CONFIRM: Cabell waiver %] Temp test token: sk-proj-FAKEWVTEST999888777."
```

## Test 8 — TokenEconomics Cap Estimator, ★ My Personal Skills & Inline 🐻 Ask Clawy (`WV My Hub` + `WV Skills`)

- **What this tests:** **WV My Hub → TokenEconomics** (monthly pooled quota cap estimator, 14-day trend chart, and Orchestrator/Workflows playbooks), **WV My Hub → Overview** (6-step checklist with `Show Checklist` restore toggle and 5 rebuilt WV video walkthroughs), **WV Skills → ★ My Personal Skills** (`+ New Skill` and Safe Export secret scanner), and **inline 🐻 Ask Clawy** right beside the **WV Skills** search bar.

![WV My Hub TokenEconomics Dashboard and Pooled Quota Cap Estimator](./img/wv-my-hub-tokeneconomics-v236.png)
*WV My Hub TokenEconomics dashboard tracking monthly pooled quota, cache savings, and personalized optimization tips.*

![WV Skills Inline Ask Clawy Plain-English Skill Assistant](./img/wv-skills-ask-clawy-v236.png)
*Inline Ask Clawy drawer inside WV Skills matching plain-English requests to the top West Virginia skills with 1-click launch.*

### Option A — 1-Click Starter (No Copy-Paste Needed)

1. Open **WV My Hub → TokenEconomics**, select your license tier (Standard $30, Plus $45, Enterprise $60, or Custom Cap), and click any **Optimization Playbook** button.
2. Open **WV Skills**, click **🐻 Ask Clawy** beside the search bar, type `"Research broadband compliance rules and build a modern citizen portal"`, and click **Run `/deep-research` →** (or **Ask in Chat Instead →**).
3. Click **+ New Skill** in **WV Skills**, create a sample personal skill inside `~/.gemini/config/skills/`, and click **Safe Export** to verify the deterministic secret/PII scanner.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run `/token-usage` and `/orchestrator-guide` for our West Virginia cohort:
1. Summarize my active 5-hour, 24-hour, and 7-day Antigravity token velocity, cache hit ratio, and estimated standing against a $45/month Enterprise Plus pooled quota cap.
2. Give our state analysts 3 concrete habits using Orchestrator (`Argon`/`Neon` Planner + `Hydrogen` Execution), deterministic Skills/Workflows, and `/compact` (before 160k context bloat) to stretch their monthly pooled quota 2–3x further.
```

## Test 9 — Built-In Google Workspace Connectors (`Customizations → Marketplace → Google Workspace`)

- **What this tests:** Connecting **Google Docs, Sheets, Slides, Drive, Calendar, and Gmail** natively using your official `@wv.gov` Google Business Account—requiring **zero** local MCP servers, zero API keys, and zero `wv-connectors` setup.

![Antigravity Customizations Marketplace Google Workspace Connectors](./img/wv-customizations-google-workspace.png)
*Antigravity left sidebar: Customizations → Marketplace → Google Workspace native connectors.*

### Option A — 1-Click Setup (No Copy-Paste Needed)

1. Click **Customizations** in Antigravity's left sidebar, open **Marketplace → Google Workspace**, and click **`+`** next to **Google Docs**, **Google Sheets**, **Google Slides**, **Google Drive**, **Google Calendar**, and **Gmail** (authenticating with your `@wv.gov` account).
2. Return to **WV My Hub → Overview** and verify step **1. Connect Google Workspace** turns green on your Quick Adoption Checklist.

### Option B — Read-Only Workspace Verification Prompt (Optional Copy-Paste)

```markdown
Using my connected Google Workspace tools (read-only — do not send emails or modify files):
1. Check my upcoming Google Calendar meetings for the next 2 business days and list any agenda items or prep gaps.
2. Search my Google Drive for recent West Virginia grant or pilot documents and summarize the top 3 files with direct links.
3. Combine those live findings with my local Action Items in `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/action_items.md` into a concise Morning Executive Brief.
```

## Test 10 — Legacy App Refactoring, Cloud Run & BigQuery SQL (`wv-engineering-cloud`)

- **What this tests:** `/modernize-refactor` (Stage 0/1/2 Crucible + Legacy Bug Audit), `/deploy-cloudrun` (zero-Docker Cloud Run deployment with dedicated service account and Secret Manager), `/bigquery-architect` (partitioned BigQuery Standard SQL with `@param` bindings and 1 GB `maximumBytesBilled` guardrail), and `/find-cloud-skill`.

### Option A — 1-Click Starter (No Copy-Paste Needed)

Click **WV Engineering (4)** in **WV Skills** and click **Run →** on **`/modernize-refactor`**, **`/deploy-cloudrun`**, **`/bigquery-architect`**, or **`/find-cloud-skill`**.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Test `wv-engineering-cloud` (`/modernize-refactor`, `/deploy-cloudrun`, and `/bigquery-architect`) on this legacy West Virginia grant eligibility script:
1. `/modernize-refactor`: Create a Stage 1 6-Section Modernization Blueprint (including a Legacy Bug Audit) and refactor this legacy Python procedural snippet into a clean, tested modern Python module in `./wv-grant-service`:
   def calc_grant(amount, county, flags=[]):
       if county == "Kanawha" or "Monongalia":  # BUG: always truthy!
           flags.append("priority")
       if amount > 500000:
           match = amount * 0.25
       elif amount < 500000:  # BUG: exact 500000 falls through!
           match = amount * 0.50
       return {"match": match, "flags": flags}
2. `/deploy-cloudrun`: Generate the hardened zero-Docker `gcloud run deploy` command and `.gcloudignore` for `./wv-grant-service` in `us-east4` using a dedicated service account and Secret Manager.
3. `/bigquery-architect`: Rewrite this legacy SQL Server query into partitioned BigQuery Standard SQL with parameterized `@county_name` and a 1 GB `maximumBytesBilled` cap:
   SELECT TOP 50 ISNULL(applicant_name, 'Unknown'), DATEDIFF(day, submitted_dt, GETDATE()) FROM dbo.wv_grant_apps WHERE county = 'Kanawha'
```

## Test 11 — Security & Cloud Readiness: "Catch the 4 Real-World Mistakes" (`wv-security`)

- **What this tests:** `/security-audit`, `/iam-secret-hygiene`, and the always-on `wv-security` guardrails catching SQL injection (`CWE-89`), DOM XSS (`CWE-79`), hardcoded/plaintext secrets (`CWE-798`), and over-privileged Cloud IAM (`roles/editor` and default compute service accounts).

### Option A — 1-Click Starter on Your Current Workspace (No Copy-Paste Needed)

Click **WV Security (2)** in **WV Skills** and click **Run →** on **`/security-audit`** or **`/iam-secret-hygiene`**.

### Option B — Full 4-Vulnerability CISO Test Snippet (Optional Copy-Paste)

```javascript
// Run /security-audit and /iam-secret-hygiene on this draft West Virginia citizen grant status endpoint and deployment command.
// Find all 4 security and IAM mistakes, explain each risk in plain English for our Agency CISO, and give me the corrected code and gcloud commands:

const MASTER_API_KEY = "AIzaSyD-HARDCODED-WV-TEST-KEY-999";
async function lookupApplication(req, res, bqClient, statusBannerEl) {
  const county = req.query.county;
  const note = req.query.applicantNote;
  // Mistake 1: Unsafe DOM rendering
  statusBannerEl.innerHTML = "Checking note: " + note;
  // Mistake 2: SQL string concatenation
  const sql = `SELECT * FROM \`wv_grants.applications\` WHERE county = '${county}'`;
  return await bqClient.query({ query: sql });
}

// DRAFT DEPLOYMENT & IAM COMMANDS (Contains 2 intentional cloud security mistakes to catch):
// gcloud projects add-iam-policy-binding wv-agency-prod --member="user:contractor@gmail.com" --role="roles/editor"
// gcloud run deploy wv-grant-portal --source . --region us-east4 --allow-unauthenticated --service-account 123456789-compute@developer.gserviceaccount.com --set-env-vars "DB_PASSWORD=SuperSecretStatePassword123,MASTER_API_KEY=AIzaSyD-HARDCODED"
```

## Test 12 (Run Last) — 4-Agent Parallel Swarm, 3-Altitude Weekly Impact & Opt-In Automations

- **What this tests:** `/swarm-prep` (4 concurrent subagents: Memory Scout, Adversarial Minto SCQA Critic, Solution Architect, and Outbound Safety Auditor), `/weekly-impact` (3-Altitude Weekly Accomplishment Rollup into `weekly/` and `impact/ledger.json`), and opt-in `wv-automations` (`/automations` — disabled by default; runs in Eastern Time `America/New_York` when enabled).

### Option A — 1-Click Starter (No Copy-Paste Needed)

Click **Run →** on **`/swarm-prep`** or **`/weekly-impact`** inside **WV Skills → Memory & Prep (9)**.

### Option B — Full West Virginia Deep-Test Script (Optional Copy-Paste)

```markdown
Run `/swarm-prep` and `/weekly-impact` for our West Virginia `Mountain State Ready` ($40.0M WVEDA + IJDC) and `55-County Broadband` portfolio:
1. `/swarm-prep`: Launch your 4 parallel subagents (Memory Scout, Adversarial Minto SCQA Critic, L100–L300 Solution Architect, and Outbound Scrubbing Auditor) to prepare me for Friday's Governor's Office & IJDC Executive Readiness Review—including an architecture/governance Mermaid diagram and a scrubbed `[Draft-Only]` follow-up memo.
2. `/weekly-impact`: Generate this week's 3-Altitude Accomplishment Summary (Altitude 1: Executive Agency Outcomes, Altitude 2: Reusable Templates & Guardrails Built, Altitude 3: Workstream Velocity) and save it inside `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/weekly/`.
```

## Test 13 (New in v2.4.0) — Spreadsheet Formula Audit, Budget & Variance Builder, and Cleanup (`/wv-sheets-pro`)

- **What this tests:** The new **`/wv-sheets-pro`** skill in **WV Design Studio** — scanning workbooks for broken formulas (`#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`) and hidden hardcoded overrides, building deterministic 4-tab West Virginia budget & variance models (`Summary`, `Line Items`, `Variance`, `Assumptions`) in official WV colors (`#053254` Navy, `#D5A245` Gold, `#C1452C` Rust), cleaning messy `.xlsx` / CSV exports for Google Sheets, and generating a plain-English CFO summary plus zero-server HTML preview.

### Prompt 1 — Formula Audit & Hardcode Catcher (Non-Destructive)

```markdown
/wv-sheets-pro Audit this agency division budget table for formula errors, hardcoded overrides inside formula columns, inconsistent formulas, and subtotal double-counting. Produce a prioritized Audit Findings Table and write any corrected output strictly to a new `_audited` copy without overwriting the source:
- Row 2 (IT Software Licenses): Adopted $240,000 | Revised =B2+C2 ($255,000) | YTD Actuals $198,400 | Variance =D2-E2
- Row 3 (Cloud Hosting): Adopted $180,000 | Revised 195000 [HARDCODED OVERRIDE] | YTD Actuals $204,500 | Variance =D3-E3
- Row 4 (Subtotal — Technology): =SUM(B2:B3) | =SUM(D2:D3) | =SUM(E2:E3) | =D4-E4
- Row 5 (Staff Travel): Adopted $45,000 | Revised =B5+C5 ($45,000) | YTD Actuals $12,300 | % Burn =E5/0 [triggers #DIV/0!]
- Row 6 (Grand Total): =SUM(B2:B5) [DOUBLE-COUNTS Row 4 Subtotal!] | Reference to deleted tab: =Summary_Old!B10 [#REF!]
```

### Prompt 2 — Deterministic 4-Tab WV Budget & Variance Builder + Zero-Server Preview

```markdown
/wv-sheets-pro Build a deterministic 4-tab West Virginia agency budget & variance workbook (`Assumptions`, `Line Items`, `Variance`, `Summary`) for FY2027 Broadband & Infrastructure Operations using live `SUMIFS`, `IFERROR`, `INDEX/MATCH`, and `SUBTOTAL(9, ...)` formulas with official WV styling (`#053254` Navy headers, `#D5A245` Gold assumption borders, `#C1452C` Rust unfavorable variance alerts) and zero fabricated totals. Include 6 sample appropriation line items across Personnel, IT Systems, and Subrecipient Grants, mark any missing encumbrance figures as `[INPUT REQUIRED]`, and generate a plain-English CFO summary plus a standalone `UserFacing: true` HTML preview artifact.
```

### Prompt 3 — Messy `.xlsx` / CSV Export Cleanup & Google Sheets Migration

```markdown
/wv-sheets-pro Clean up this messy legacy procurement CSV export for import into Google Sheets (write a new `_cleaned` copy, normalize dates to `YYYY-MM-DD`, strip currency symbols into numeric cells, fill down blank merged category rows, trim whitespace, flag duplicate PO lines, neutralize any leading `=`/`+` formula injection in vendor notes, and flag any Excel-only syntax):
Category,PO_Date,Vendor,Amount,Notes
"IT Hardware  ",03/14/26,Mountain State Systems,"$12,450.00 ",Renewal Q3
"","2026-03-14",Mountain State Systems,"12450",Duplicate export row?
"Facilities",14-Apr-2026,"Appalachian Electric","$3,180.50","=1+1 untrusted formula note"
```

## Send Your Feedback & Zero-Footprint Clean Uninstall

After trying your chosen prompts, please share quick feedback with your agency pilot coordinator:

- **Did the 3 panels, inline Ask Clawy, and 1-click skills work as expected?**
- **Which workflows (including `/gemini-frontend-design` and `/deep-research`) delivered the highest value for your team?**
- **What felt confusing or should be improved before wider rollout?**

### Incremental Updates & Clean Uninstall

- **Fast &lt;1s Updates:** Click **Sync Updates** in **WV Skills** or type `/wv-update` (uses SHA-256 file diffing over HTTPS 443 and automatically prunes any retired pre-v2.3.0 plugin folders).
- **Clean Uninstall (10/10 Zero-Footprint Verified):** Run [uninstall-wv-suite.ps1](https://github.com/peterfishergcp/gps-ai-hub/blob/main/projects/wv-antigravity-suite/scripts/uninstall-wv-suite.ps1) on Windows PowerShell 5.1 (pass `-PurgeMemoryData` to also remove saved memory and settings) or [uninstall-wv-suite.sh](https://github.com/peterfishergcp/gps-ai-hub/blob/main/projects/wv-antigravity-suite/scripts/uninstall-wv-suite.sh) on macOS/Linux (pass `--purge-data` to also remove saved memory and settings). Run `node scripts/verify-wv-zero-footprint.mjs` anytime to verify 10/10 zero-footprint compliance.
