# Microsoft Outlook Connector Temporal Enhancer Skill (`outlook_connector_skill`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

---

## Overview
This directory contains the standalone **Microsoft Outlook Temporal Search & Thread Synthesis Skill ([`SKILL.md`](./SKILL.md))** (`outlook-connector-temporal-enhancer`) for **Gemini Enterprise**.

### Key Capabilities
- **Temporal Date Reasoning**: Anchors relative temporal expressions (`today`, `latest`, `oldest`, `last week`) to current system time and sorts results chronologically by `receivedDateTime`.
- **Conversation Thread Aggregation**: Groups related email messages by `conversationId` / `Subject` to reconstruct full chronological email threads.
- **Clickable `webLink` Citations**: Ensures every referenced email includes a direct clickable link to open the message in Outlook on the Web (`OWA`).
