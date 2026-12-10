# Public Sector Antigravity Admin Suite (`v1.6.1`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

A dedicated, **opt-in IT Admin & Project Owner plugin** (`AGY Admin Center`) for **Public Sector IT Admins, Cloud Platform Engineers & GCP Project Owners** - intentionally kept **separate** from the end-user **Generic Antigravity Suite** so standard knowledge workers never see privileged IAM, WIF, or billing commands while IT Admins get turnkey, dry-run-first playbooks, embedded Gemini Enterprise project dashboards, and validated Layer 3 `agency-config.json` exports.

## Safe Tag-Pinned Install (Immutable Release Tag, Zero Pipe-to-Shell, Zero Temp Writes)

Always download and execute from an **immutable release tag** (`agy-admin-v1.6.1` — never pipe mutable `main` into a shell):

- **macOS / Linux / Cloud Shell:**
  ```bash
  TAG="agy-admin-v1.6.1"; S="$HOME/.gemini/config/.install_stage_dl"; mkdir -p "$S" \
    && curl --proto '=https' --tlsv1.2 -fsSL "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${TAG}/projects/generic-agy-admin-suite/scripts/install-agy-admin.sh" -o "$S/install-agy-admin.sh" \
    && bash "$S/install-agy-admin.sh" --ref "$TAG" \
    && rm -rf "$S"
  ```
- **Windows PowerShell 5.1+:**
  ```powershell
  $Tag="agy-admin-v1.6.1"; $s="$env:USERPROFILE\.gemini\config\.install_stage_dl"; New-Item -ItemType Directory -Force $s | Out-Null;
  Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/$Tag/projects/generic-agy-admin-suite/scripts/install-agy-admin.ps1" -OutFile "$s\install-agy-admin.ps1";
  powershell -NoProfile -ExecutionPolicy Bypass -File "$s\install-agy-admin.ps1" -Ref $Tag; Remove-Item -Recurse -Force $s
  ```
- **Incremental `<1s` Updates (Path-Confined & SHA-256 Verified):** Run `/agy-admin-update` inside Antigravity (supports `--ref <tag>` for pinned upgrades or rollback). When upgrading from installs older than `1.6.1`, run the updater twice with `--ref agy-admin-v1.6.1` (first run updates skills, sidecar, and the `1.6.1` updater; second run updates `README.md` and `plugin.json`), or re-run the tag-pinned installer above in one step, then reload the Antigravity window.

## 6-Tab `AGY Admin Center` Sidecar UI (`v1.6.1`)

1. **Admin** - Top frosted **Clawy Ask & Vertex AI Gemini Live** pill, dismissible warm-cream **M-W-F Scheduled Drop** banner, computed Security Posture KPI (never hardcoded), interactive action queue, display-only advisories (zero remote prompt execution), and local `admin_audit_log.md` ledger.
2. **Playbooks (8)** - Numbered color-coded cards with pure-SVG mini schematic previews, `2-Col Grid` / `Detailed List` toggle, category & risk filters, 1-click `Run ->`, inline `Edit Prompt`, and `SKILL.md` viewer (including `/admin-user-spend-caps` for reseller-billed projects).
3. **Dashboards (5 Embedded Project-Scoped Sub-Tabs)** - 1-click keyless **`Refresh Live (GCP REST)`** pulling Discovery Engine (`licenseConfigs`, `userLicenses`, `engines`, `dataStores` + SDP), Cloud Run v2, IAM primitive roles, Billing, and auto-discovered BigQuery `_AllSpans` (`maximumBytesBilled=1GB`) into auto-saved `snapshots/<projectId>.json` across **Adoption & Rollout**, **Developer Tools & Metrics**, **Usage & Spend**, **Managed Users**, and **Data Stores**, plus Telemetry Source Status Pills, `Import JSON` offline fallback, `Print / Save as PDF`, and `Open / Download HTML`.
4. **Security** - Project-scoped CMEK / WIF / Resource Access Control cards, 1-click `Refresh Live (GCP REST)`, 6-control IAM & Cloud Run drift matrix, Cloud Run + IAP inventory, and 1-click read-only audits.
5. **Tokenomics** - Pooled `$` quota utilization, per-user BAIC metering, Billing Spend Caps, a read-only **User Caps** Firestore source (`agy-spend-caps/documents/usage`) with zero-retention fallback rows and reseller `/admin-user-spend-caps` setup pointer (server-side cap, applied within minutes; stores user email & usage totals only), read-only 3P Anthropic posture, `_AllSpans` utilization, and interactive Floor-First commercial simulator.
6. **Permissions & Groups** - Strict Least-Privilege Default deployer profile (SA-scoped `actAs` + Org Policies), optional Zone 2 non-prod sandbox reference, IT bootstrap-only JIT roles, and validated Layer 3 `agency-config.json` / `Antigravity Templates` export.

## Provenance & 9-Gate Verification

- **Watermark ID:** `PF-AGY-ADMIN · v1.6.1` (subtle sidecar footer, native `plugin.json` metadata, and `version-manifest.json` provenance block — zero telemetry or phone-home).
- **9-Gate Admin Audit:** Run `node scripts/verify-admin-suite.mjs` to verify zero unsafe DOM sinks, zero internal leaks/secrets, mandatory rollback guidance, tag-pinned installers, brand isolation, and dist zip / manifest SHA-256 integrity.
