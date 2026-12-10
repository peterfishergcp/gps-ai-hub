# Partner Work Evaluator (`partner-work-evaluator`) — Dual-Layer, 6-Pillar Partner Assessment Skill & Scoring Dashboard

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

A lightweight, zero-dependency **Agent Skill (`SKILL.md`)** and **interactive 6-metric HTML scoring dashboard** for evaluating partner-submitted architectures, codebases, demos, and customer impact packets across **6 Google Cloud Solution Pillars** without brittle 50-point manual code rubrics.

---

## One-Prompt Command for Google Antigravity

Paste this single prompt directly into **Google Antigravity** (Desktop or CLI) to install the portable `SKILL.md` (plain Markdown only - zero external script execution) and immediately evaluate a partner submission or test either bundled example:

```text
Install the Partner Work Evaluator skill locally into ~/.gemini/config/skills/partner-work-evaluator/SKILL.md from projects/partner-work-evaluator/skill/partner-work-evaluator/SKILL.md in peterfishergcp/gps-ai-hub (download only the plain Markdown SKILL.md over HTTPS TLS 1.2+ with zero remote script execution, and confirm the file saved cleanly). Then run /partner-work-evaluator on the partner submission folder or document I share next — or run a demo pass on projects/partner-work-evaluator/examples/02-data-analytics-medicaid-lakehouse/submission_packet.md — and render the 6-metric interactive HTML scoring dashboard with a What-If verification simulator.
```

### Optional 1-Step Manual Install (Zero Git Required)
- **Local Clone (macOS / Linux):**
  ```bash
  mkdir -p ~/.gemini/config/skills/partner-work-evaluator && cp projects/partner-work-evaluator/skill/partner-work-evaluator/SKILL.md ~/.gemini/config/skills/partner-work-evaluator/SKILL.md
  ```
- **Local Clone (Windows PowerShell):**
  ```powershell
  New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\skills\partner-work-evaluator" | Out-Null; Copy-Item "projects\partner-work-evaluator\skill\partner-work-evaluator\SKILL.md" "$env:USERPROFILE\.gemini\config\skills\partner-work-evaluator\SKILL.md"
  ```
- **Portable Everywhere:** Because [`SKILL.md`](./skill/partner-work-evaluator/SKILL.md) has zero runtime dependencies, you can also upload it directly into **Google Antigravity**, **Gemini Skills**, or **Workspace Studio**.

---

## Core Design: Why Dual-Layer Beats Rigid Code Rubrics

Frontier models already recognize clean, secure, maintainable engineering. Feeding them manufactured 50-point code-style rubrics or toy "good code" examples adds noise and overfits reviews to superficial style. Conversely, frontier models **cannot** guess your organization's definition of business success (such as seats unblocked, live customer pilots, or open-source traction like `>2,000` GitHub stars).

`partner-work-evaluator` separates evaluation into **two uncontaminated lenses (50% / 50%)**:

```mermaid
flowchart LR
  Sub["Partner Submission Packet\n(Repo, Terraform, Docs, Impact Claims)"] --> Tag["Step 1: Blind Framing &\n6-Pillar Domain Tagging"]
  Tag --> L1A["Lens 1 - Pass A\nGemini Frontier\n(Blind Technical Review)"]
  Tag --> L1B["Lens 1 - Pass B\nClaude Cold-Start\n(Blind Second Opinion)"]
  Tag --> L2["Lens 2 - Impact Profile\nSeats, Traction, Repeatability\n(Anti-Hype Evidence Gate)"]
  L1A --> Syn["Side-by-Side Synthesis\nConsensus vs. Disagreements"]
  L1B --> Syn
  Syn --> Dash["6-Metric Composite Score (0-100)\n+ Interactive HTML Dashboard\n+ Top 3 Partner Follow-Ups"]
  L2 --> Dash
```

### The 6 Google Cloud Solution Pillars (Lightweight Context Lens)
1. **Geospatial** - Google Maps Platform, Earth Engine, BigQuery GIS / spatial analytics, imagery, and location intelligence.
2. **Application Modernization** - Legacy monolith refactoring, API modernization, containerization, cloud-native patterns, and CI/CD upgrades.
3. **Security** - Vulnerability posture & least privilege, **identity management as a whole** (Okta, Microsoft Entra ID, WIF/SSO, RBAC), and **agent management & governance**.
4. **Infrastructure** - Cloud leverage and operations across **Cloud Run**, **GKE**, networking, reliability, and cost efficiency (beyond basic lift-and-modernize).
5. **Data Analytics** - **BigQuery**, data pipelines, **Cloud Data Fusion**, streaming/batch ETL, Dataplex data quality, and analytics governance.
6. **AI** - Agents, **Gemini Agent**, **Gemini Enterprise**, portable **skills (`SKILL.md`)**, MCP/tool integrations, and model evaluation hygiene.

### The Anti-Hype Evidence Gate (Lens 2)
Every business outcome claim is tagged explicitly:
- **`[VERIFIED]`** (`100%` credit) - Backed by inspectable proof (live repo stats, benchmark logs, test results, or redacted customer sign-off).
- **`[SELF-REPORTED]`** (**capped at `50%` credit**) - Stated in a deck or write-up without independent evidence attached.
- **`[MISSING]`** (`0%` credit) - Important outcome signal absent from the packet.

---

## Dashboard Screenshots & Included Worked Examples

| Example | Primary Pillars | Tech (50%) | Impact (50%) | Agreement | Composite | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **[Example #1: CivicPermits Accelerator](./examples/01-ai-geospatial-civicpermits/submission_packet.md)** | **AI**, **Geospatial** *(all 6 tagged)* | `77 / 100` | `73 / 100` | `96%` | **`75 / 100`** | `Approve with Minor Revisions` *(1 blocking Cloud Run/IAM gap + 1 unverified seats claim)* |
| **[Example #2: Medicaid Analytics Lakehouse](./examples/02-data-analytics-medicaid-lakehouse/submission_packet.md)** | **Data Analytics**, **Security** *(Geospatial N/A)* | `91 / 100` | `86 / 100` | `96%` | **`89 / 100`** | `Approve & Showcase` *(0 blocking gaps; verified `1,250` seats, `68%` SLA speedup, `$1.4M/yr` offload)* |

### Example #1 - AI & Geospatial (`75 / 100` Scorecard + Dual-Model Diff)
Open [`examples/01-ai-geospatial-civicpermits/scoring_dashboard.html`](./examples/01-ai-geospatial-civicpermits/scoring_dashboard.html) locally in any browser (zero server required) to try the live What-If simulator checkboxes.

![Example 1 AI and Geospatial 6-Metric Scorecard](./docs/screenshots/01-ai-geospatial-scorecard.png)

![Example 1 Dual-Model Gemini vs Claude Side-by-Side Diff](./docs/screenshots/01-ai-geospatial-dual-model.png)

### Example #2 - Data Analytics & Security (`89 / 100` Scorecard + 6-Pillar Coverage Map)
Open [`examples/02-data-analytics-medicaid-lakehouse/scoring_dashboard.html`](./examples/02-data-analytics-medicaid-lakehouse/scoring_dashboard.html) locally in any browser to test how removing evidence proof triggers the 50% Anti-Hype Cap in real time.

![Example 2 Data Analytics and Security 6-Metric Scorecard](./docs/screenshots/02-data-analytics-scorecard.png)

![Example 2 6-Pillar Coverage Map](./docs/screenshots/02-data-analytics-pillars.png)

---

## Repository Layout

```text
projects/partner-work-evaluator/
├── README.md                                                # Overview, disclaimer, one-prompt Antigravity install, and screenshots
├── skill/
│   └── partner-work-evaluator/
│       └── SKILL.md                                         # Portable 6-pillar dual-layer skill (zero dependencies)
├── examples/
│   ├── 01-ai-geospatial-civicpermits/
│   │   ├── submission_packet.md                             # Sample partner packet #1 (AI + Geospatial)
│   │   └── scoring_dashboard.html                           # Self-contained interactive HTML scoring dashboard
│   └── 02-data-analytics-medicaid-lakehouse/
│       ├── submission_packet.md                             # Sample partner packet #2 (Data Analytics + Security)
│       └── scoring_dashboard.html                           # Self-contained interactive HTML scoring dashboard
└── docs/
    └── screenshots/
        ├── 01-ai-geospatial-scorecard.png
        ├── 01-ai-geospatial-dual-model.png
        ├── 02-data-analytics-scorecard.png
        └── 02-data-analytics-pillars.png
```

---

## Customizing Your Impact Signal Profile

Edit the `impact_preferences` block inside [`skill/partner-work-evaluator/SKILL.md`](./skill/partner-work-evaluator/SKILL.md) to reflect your program's exact priorities (for example, changing the GitHub star threshold from `>2,000`, adjusting seat-unblock targets, or adding sector-specific hard disqualifiers such as FedRAMP, HIPAA, or CJIS requirements) without touching the unbiased dual-model technical review logic.
