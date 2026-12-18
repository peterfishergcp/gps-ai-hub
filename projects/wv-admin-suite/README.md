# West Virginia Antigravity Admin Suite (`v1.7.4`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

A dedicated, **opt-in IT Admin & Project Owner plugin** (`WV Admin Center`) for **State of West Virginia IT Admins, WVOT Engineers & GCP Project Owners** - intentionally kept **separate** from the end-user **WV Antigravity Suite** so standard knowledge workers never see privileged IAM, WIF, or billing commands while IT Admins get turnkey, dry-run-first playbooks, keyless 1-click Live GCP REST project dashboards, and validated Layer 3 `agency-config.json` exports.

## Safe Tag-Pinned Install (Immutable Release Tag, Zero Pipe-to-Shell, Zero Temp Writes)

Always download and execute from an **immutable release tag** (`wv-admin-v1.7.4` — never pipe mutable `main` into a shell):

- **macOS / Linux / Cloud Shell:**
  ```bash
  TAG="wv-admin-v1.7.4"; S="$HOME/.gemini/config/.install_stage_dl"; mkdir -p "$S" \
    && curl --proto '=https' --tlsv1.2 -fsSL "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${TAG}/projects/wv-admin-suite/scripts/install-wv-admin.sh" -o "$S/install-wv-admin.sh" \
    && bash "$S/install-wv-admin.sh" --ref "$TAG" \
    && rm -rf "$S"
  ```
- **Windows PowerShell 5.1+:**
  ```powershell
  $Tag="wv-admin-v1.7.4"; $s="$env:USERPROFILE\.gemini\config\.install_stage_dl"; New-Item -ItemType Directory -Force $s | Out-Null;
  Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Tag/projects/wv-admin-suite/scripts/install-wv-admin.ps1" -OutFile "$s\install-wv-admin.ps1";
  powershell -NoProfile -ExecutionPolicy Bypass -File "$s\install-wv-admin.ps1" -Ref $Tag; Remove-Item -Recurse -Force $s
  ```
- **Incremental `<1s` Updates (Path-Confined & SHA-256 Verified):** Run `/wv-admin-update` inside Antigravity (supports `--ref <tag>` for pinned upgrades or rollback). From installs older than `1.6.1`, run the updater twice (first with `--ref wv-admin-v1.7.4` to update skills, sidecar, and the updater, then once more so the new updater brings `README.md` and `plugin.json`) or run the one-step installer above, then reload the window.

## 7-Tab `WV Admin Center` Sidecar UI (`v1.7.4`)

1. **Admin** - Tasteful dismissible **M-W-F What's New** drop banner (`MON` / `WED` / `FRI`), frosted Ask pill with Clawy mascot + Vertex AI Gemini Live voice controls, computed Security Posture KPI (never hardcoded), interactive action queue, display-only advisories (zero remote prompt execution), and local `admin_audit_log.md` ledger.
2. **Playbooks (10)** - Numbered, color-coded frosted showcase cards (`01`..`10`, including `/admin-deploy-dashboards` for the bundled browser-only Cloud Run + IAP Admin Dashboards app) with pure-SVG mini schematic previews, `Detailed List` / `2-Col Grid` toggle, 1-click `Run ->`, inline `Edit Prompt`, and `SKILL.md` viewer.
3. **Dashboards (5 Embedded Project-Scoped Sub-Tabs + 1-Click Live GCP REST)** - Authenticate using your active `gcloud` CLI (Windows `%USERPROFILE%\g\google-cloud-sdk\bin\gcloud.cmd` & `%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd` hardened) or local ADC, with automatic corporate Root CA PEM trust (`~/.gemini/config/.corp-ca.pem`, `C:\ProgramData\Google\corp-ca.pem`, `NODE_EXTRA_CA_CERTS`) and `HTTPS_PROXY` CONNECT tunneling. For locked-down Windows laptops where IT does not want `gcloud` installed locally, run **`/admin-deploy-dashboards`** to deploy the bundled zero-dependency read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, dedicated `admin-dashboards-ro` SA with `roles/viewer` + `roles/serviceusage.serviceUsageConsumer` only, live `ratev2` WTU clocks, Spend-Cap v2 telemetry, and opt-in fail-closed 1-click Unblock). Click **`Refresh Live (GCP REST)`** to pull real-time **Adoption & Rollout** (Discovery Engine seats — requires `roles/viewer` + `roles/serviceusage.serviceUsageConsumer`; note `roles/discoveryengine.viewer` omits seat lists), **Developer Tools & Metrics** (BigQuery `_AllSpans`), **Usage & Spend**, **Managed Users**, and **Data Stores**.
4. **Security** - Project-scoped CMEK / WIF / Resource Access Control cards, 6-control IAM & Cloud Run drift matrix, Cloud Run + IAP inventory, and 1-click read-only audits.
5. **Tokenomics** - Live **Org Pooled WTU Quota & Floating 7-Day Reset Clock (`ratev2`)** from Cloud Monitoring, pooled `$` quota utilization, 2-meter breakdown (Thinking & Reasoning vs VM Sandbox), read-only 3P Anthropic model posture (`OFF` by default, 1P Gemini Frontier First), `_AllSpans` utilization, read-only Firestore **User Caps** (Spend-Cap v2 with Pacific Time billing reset, weekly pool cap, cycle-scoped reset offsets, and `/admin-user-spend-caps`), Metadata-only logging checks, and interactive Floor-First commercial simulator.
6. **Permissions & Groups** - Strict Least-Privilege Default deployer profile (SA-scoped `actAs` + Org Policies), optional Zone 2 non-prod sandbox reference, IT bootstrap-only JIT roles, and validated Layer 3 `agency-config.json` / `Antigravity Templates` export.
7. **MDM Policy (`/admin-mdm-policy`)** - Export-only Antigravity Desktop GA `admin_settings.json` Policy Builder with fail-closed `authControls` (`dependentRequired` + `wifProvider` validation), Cloud Console precedence notice, WV Suite Marketplace Lock preset, Metadata-only logging protection, collapsible 2-minute sandbox pilot guide, and macOS/Windows/Linux dry-run + rollback commands.

## Provenance & 10-Gate Verification

- **Watermark ID:** `PF-WV-ADMIN · v1.7.4` (subtle sidecar footer, native `plugin.json` metadata, and `version-manifest.json` provenance block — zero telemetry or phone-home).
- **10-Gate Admin Audit:** Run `node scripts/verify-admin-suite.mjs` to verify zero unsafe DOM sinks, zero internal leaks/secrets, mandatory rollback guidance, tag-pinned installers, brand isolation, zero manifest dot-files, and dist zip / manifest SHA-256 integrity.
