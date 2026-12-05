# SharePoint Federated Connector Quality Enhancer Skill (`sharepoint_federated_skill`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

---

## Overview
This directory contains the standalone **SharePoint Federated Connector Quality Enhancer Skill ([`SKILL.md`](./SKILL.md))** (`sharepoint-federated-quality-enhancer`) for **Gemini Enterprise**.

### Key Capabilities
- **Native Browser PDF Deep Links (`#page=N`)**: Strips `?web=1` from `.pdf` SharePoint URLs and applies physical page calculation rules (`+1` Cover Page / 0-index adjustment) so clicking a citation opens the PDF directly to the cited page.
- **Word Online Browser Viewing (`?web=1`)**: Preserves or appends `?web=1` on `.docx`, `.pptx`, and `.xlsx` files so clicking a link opens Word/PowerPoint/Excel Online in the browser instead of triggering a local file download.
- **Section Verification**: Prevents citing Table of Contents (TOC) listings when searching for specific document sections.
