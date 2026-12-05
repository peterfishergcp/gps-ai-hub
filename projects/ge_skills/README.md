# Gemini Enterprise Skills Catalog (`/ge_skills`)

Production-ready **Gemini Enterprise Skills (`SKILL.md`)** and companion **BYO MCP Connectors** designed to elevate retrieval precision, citation quality, domain-specific auditing, and deterministic PII governance.

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

---

## 📁 Featured Skills

### 1. 📄 **[Microsoft 365 SharePoint & Outlook Quality Enhancer Suite (`ge_m365_connector_skill`)](ge_m365_connector_skill/)**
- **Subfolders**:
  - **[`m365_combined_skill/`](ge_m365_connector_skill/m365_combined_skill/)**: Unified SharePoint & Outlook Federated/MCP Quality Skill (`m365-sharepoint-outlook-quality`).
  - **[`sharepoint_federated_skill/`](ge_m365_connector_skill/sharepoint_federated_skill/)**: Zero-infrastructure upgrade for the **Out-of-the-Box (OOTB) Standard SharePoint Federated Connector** (`sharepoint-federated-quality-enhancer`).
  - **[`outlook_connector_skill/`](ge_m365_connector_skill/outlook_connector_skill/)**: Standalone Microsoft Outlook temporal search & conversation thread synthesis skill (`outlook-connector-temporal-enhancer`).
- **Capabilities**:
  - **File-Type-Aware URL Formatting**: Strips `?web=1` on `.pdf` files and applies the `+1` Cover Page / 0-index rule so `#page=N` jumps to the exact physical page in the browser PDF reader, while **enforcing `?web=1` on `.docx`/`.pptx`/`.xlsx` files** so clicking links opens Word/PowerPoint/Excel Online in the browser instead of downloading files to disk.
  - **Temporal Date Reasoning & Thread Synthesis**: Anchors relative Outlook queries (`today`, `latest`, `oldest`, `last week`) to system time and reconstructs chronological email conversation threads with clickable `webLink` citations.
