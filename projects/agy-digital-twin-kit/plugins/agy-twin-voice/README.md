# AGY Twin Voice, Anti-Slop & Outbound Guardrails (`agy-twin-voice`)

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

Keeps every email, chat message, memo, and external deliverable sounding like a real human specialist - while enforcing Draft-Only safety and scanning outbound text for exposed credentials, PII, or unresolved placeholders.

## Included Capabilities

- **Always-On Writing & Safety Rules (`rules/AGENTS.md`):** Enforces BLUF clarity, `[Draft-Only]` channel headers, punctuation restraint, and zero AI clichés across every turn.
- **Slash Skills:**
  - `/twin-voice-draft`: Drafts stakeholder emails, Teams/Chat messages, formal agency letters, and executive memos calibrated to `~/antigravity-twin/memory/profile/voice.md`.
  - `/no-ai-slop`: Rewrites or audits drafts to eliminate 17 common LLM filler patterns while preserving exact numbers, dates, flags, and citations.
  - `/outbound-scrub`: Runs `scripts/scrub_and_slop_scanner.mjs` to catch leaked secrets/tokens, SSNs, unresolved `[CONFIRM: ...]` markers, and filler phrasing before external sharing.
- **Optional Deterministic Lifecycle Hooks (`hooks.json`):** Fast `< 50ms` `PreToolUse` safety gate (`pre_tool_guardrails.mjs`, shipped disabled by default for zero-Node corporate laptops and one-click toggleable on developer workstations).
