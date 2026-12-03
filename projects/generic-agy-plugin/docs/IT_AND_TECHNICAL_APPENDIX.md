# IT & Technical Appendix (`v2.0.4`)

This appendix consolidates technical architecture, network allowlisting, offline installation options, security review settings, and skill/connector verification details for Agency IT administrators, security reviewers, and pilot facilitators.

---

## 1. Corporate Network Allowlist & Offline `.zip` Installation

For agencies whose corporate firewalls restrict `github.com` or `raw.githubusercontent.com`:

- **Option A — Offline Pre-Built `.zip` Installer (`< 2 Seconds`, Zero Git or Internet Required):**
  IT can distribute [`dist/generic-agy-plugin.zip`](../dist/generic-agy-plugin.zip) (`< 750 KB`) via an internal software share, SharePoint folder, or intranet portal. After extracting `generic-agy-plugin.zip`, employees or IT endpoint scripts run:
  - **Windows PowerShell:**
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\scripts\install-agy-suite.ps1
    ```
  - **macOS / Linux:**
    ```bash
    bash ./scripts/install-agy-suite.sh
    ```
- **Option B — Agency-Hosted Internal Git Mirror:**
  Clone `projects/generic-agy-plugin` into your agency's internal GitHub Enterprise, GitLab, or Cloud Source repository and pass `--zip-url <INTERNAL_HTTPS_ZIP_URL> --sha256 <64-HEX>` to `install-agy-suite.sh` (or `-ZipUrl` / `-ExpectedSha256` to `install-agy-suite.ps1`) so staging stays strictly inside `~/.gemini/config/` with fail-closed SHA-256 verification.
- **Zero Extra Laptop Dependencies:** All **7 plugins** (6 core + opt-in `agy-twin-automations`), **38 curated skills**, **3 UI sidecars** (`My Hub`, `Skills` with inline `Ask Clawy 🐻`, and `Preview` with `Save to Downloads ↓` & `Open in Browser ↗`), and 4 opt-in `"builtin": "schedule"` automations run natively on Antigravity's built-in sidecar runtime—shipping **zero** local `mcp_config.json` stdio processes, **zero** `hooks.json` subprocesses, **zero** `/tmp` or `%TEMP%` writes, and **zero** separate `Node.js`, `Python`, `npm`, `pip`, or `Docker` installations on staff laptops.
- **Clean Uninstall (`1` Command):** Run `powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-agy-suite.ps1 -PurgeMemoryData` (Windows) or `bash ./scripts/uninstall-agy-suite.sh --purge-data` (macOS/Linux).

---

## 2. Antigravity Request Review Security Policy (`Default` vs. `Turbo`)

- **Recommended Pilot Setting (`Default`):** Keep Antigravity's **Request Review** mode (bottom-right of the chat input bar) set to **Default** (*"Ask before sensitive operations"*). During initial plugin installation, employees will click **Accept** a few times; this preserves standard human-in-the-loop command confirmation without weakening workstation guardrails.
- **Agency IT-Managed `Turbo` Policy & Switching Back:** Organization administrators can centrally disable **Turbo** mode (*"Run all commands without restrictions"*) in Google Cloud Console under Gemini Enterprise / Antigravity Admin Settings. If IT temporarily permits **Turbo** mode during a supervised onboarding workshop, instruct participants to click **Turbo ▾** in the bottom-right corner of the chat box immediately after Step 2 and select **Default**.

---

## 3. Core Suite Technical Verification Matrix (`Prompts 1–10`)

| Prompt | Plugin & Slash Skills Exercised | Technical & Security Capabilities Verified |
| :--- | :--- | :--- |
| **Prompt 1** | `agy-design-studio` (`/agy-dashboard`, `/slides`, `/doc-design`, `Preview` sidecar) | Serverless `<agent-embed>` rendering (`dashboard-standalone.html`, `deck.html`, `flyer.html`) inside **`Preview`** with **`Save to Downloads ↓`** (exact `Downloads/<file>.html` banner) & **`Open in Browser ↗`**—zero `127.0.0.1` ports, zero `python3 -m http.server`, and zero raw `index.html` code views. |
| **Prompt 2** | `agy-onboarding` (`/model-guide`, `/orchestrator-guide`, `/token-usage`) | Visual model selector + CLI (`/model`) switching, `Orchestrator (Neon / Argon / Carbon)` + `Gemini 4 Hydrogen` execution, local token telemetry (`token_usage_report.mjs` + hoverable token meter), pooled subscription quota vs. PayGo `Claude Sonnet`/`Claude Opus` routing, and 2-Pass Dual-Model review. |
| **Prompt 3** | `agy-onboarding` (`/agy-onboard`, `/inbox-triage`, `/daily-brief`, `/my-voice`, `/agy-update`) | Local `~/.gemini/antigravity/plugin_data/my-antigravity/memory/profile/` awareness, deterministic escalation bucketing, **Unreadable-Attachment Fail-Safe Hold** on 0-byte/corrupt attachments, and `[Draft-Only — Do Not Auto-Send]` enforcement. |
| **Prompt 4** | `agy-public-workflows` (`/foia-expert`, `/legal-procurement-review`, `/policy-program-audit`) | Google Vault + Microsoft Purview KQL syntax, `5 U.S.C. § 552(b)(5)` & `(b)(6)` line-by-line segregability + Vaughn Index, `1:3:9` sovereign-immunity/non-appropriation/AI-training redlines, and cross-document variance detection. |
| **Prompt 5** | `agy-engineering-cloud` (`/modernize-refactor`, `/deploy-cloudrun`, `/bigquery-architect`, `/find-cloud-skill`) | Stage 1 6-Section Modernization Blueprint + Legacy Bug Audit (`flags=[]`, truthy `or`, boundary `500000`), non-root source Cloud Run deploy with dedicated SA & Secret Manager, and parameterized BigQuery Standard SQL (`1 GB` `maximumBytesBilled`). |
| **Prompt 6** | `agy-security` (`/security-audit`, `/iam-secret-hygiene`, always-on `rules/AGENTS.md`) | Catches and remediates `CWE-79` DOM XSS (`.innerHTML` -> `.textContent`), `CWE-89` SQL injection (`@county` parameter), `CWE-798` hardcoded/plaintext env secrets (`--set-secrets`), and `CWE-250`/`CWE-284` primitive `roles/editor` + default compute SA (`--no-allow-unauthenticated` + Entra-synced Google group IAM). |
| **Prompt 7** | Built-in **Google Workspace** Connectors + `agy-second-brain` (`/deep-research`) | Verifies native **`Customizations → Marketplace → Google Workspace`** connector readiness (Docs, Sheets, Slides, Drive, Calendar, Gmail), `My Hub` Quick Adoption Checklist tracking (`Show Checklist` restore toggle), and parallel multi-source `/deep-research` verification. |
| **Prompt 8** | `agy-second-brain` (`/memory`, `/meeting-notes`, `/meeting-prep`, `/no-ai-slop`, `/outbound-scrub`, `My Hub`) | Verifies local UTF-8 Personal Memory creation (`~/.gemini/antigravity/plugin_data/my-antigravity/memory/`), 4-Tier Recency Compaction, AI Inbox `action_items.md` (`Suggested to-dos` + `Topics to catch up on`), `>21d` contact staleness clearing, Adversarial Minto SCQA pushback coaching, and deterministic secret/placeholder/slop scrubbing (Node + zero-Node regex fallback). |
| **Prompt 9** | `agy-second-brain` (`/swarm-prep`, `/weekly-impact`) & Scheduled Automations (`/automations`) | Verifies parallel 4-subagent fan-out (`context-memory-scout`, `scqa-redteam-critic`, `domain-solution-architect`, `outbound-safety-auditor`), 3-Altitude `weekly/YYYY-WXX.md` + `impact/ledger.json` persistence, and opt-in (`disabled: true`) cron schedule configuration. |
| **Prompt 10** | `agy-design-studio` (`/gemini-frontend-design`) & `Skills` (`🐻 Ask Clawy`) | Verifies inline plain-English **`Ask Clawy`** skill matching in **`Skills`** and accessible WCAG AA single-file web UI generation via `/gemini-frontend-design` rendered inside **`Preview`**. |

---

## 4. Government Services (`public_sector`) Fallback Matrix (`PS-1–PS-7`)

| Prompt & Slash Skill | Works Without External Connectors? | Expected Technical Behavior When No External System Is Connected |
| :--- | :--- | :--- |
| **PS-1:** `/document-intake-cleanup-and-validation` | **Yes — 100% Standalone** | Evaluates pasted/uploaded paystubs, leases, and residency proofs directly; runs deterministic gross-income math and mixed-packet Tier 2 shelter holds. |
| **PS-2:** `/plain-language-notice-generator` | **Yes — 100% Standalone** | Rewrites pasted municipal/state advisories into plain language while preserving 100% of dates, streets, phone numbers, and verbatim `40 CFR § 141.205` blocks. |
| **PS-3:** `/public-records-redaction` | **Yes — 100% Standalone** | Redacts pasted records line-by-line using bundled `citation_guide.md` (`5 U.S.C. § 552(b)(4), (b)(5), (b)(6), (b)(7)(E)/(F)` + state counterparts) with officer review flags. |
| **PS-4:** `/foia-request-processing` | **Yes (Pasted Hits or Google Workspace)** | Evaluates pasted repository hits (or Drive/Gmail via Google Workspace connectors) to build the 3-table Officer Report, and **logs unconnected systems (`ServiceNow`, `SMS`) in the `Gaps` table**. |
| **PS-5:** `/rfp-vendor-evaluation` | **Yes — Partial External Flag by Design** | Compiles page-cited Mandatory Pass/Fail and Scored Evidence tables without ranking vendors, while **marking external database checks (`SAM.gov` debarment) as `Cannot Verify`**. |
| **PS-6:** `/expense-auditor` | **Tier-2 `.gov` Web Fallback (or Award Terms)** | Audits ledger math deterministically against `2 CFR Part 200`; falls back to official `.gov` lookup (`ecfr.gov` / `gsa.gov`) when online, or flags external rate lookups cleanly. |
| **PS-7:** `/policy-and-statute-assistant` | **Strict Anti-Hallucination Gate** | Checks official `.gov` (`ecfr.gov` / `govinfo.gov`) sources when online. **If offline, intentionally withholds unverified statutory quotes** and outputs `[⚠️ RETRIEVAL TIMEOUT: Official endpoint unreachable...]` + a drafted Policy Clarification Request (`PCR`). |
