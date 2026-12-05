# Least-Privilege SharePoint (Sites.Selected) Scope Auditor MCP Server v2.0

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

## What's New in `v2.0.0`

1. **Official MCP Skills Extension (`io.modelcontextprotocol/skills`, SEP-2640):**
   - Publishes `skill://sharepoint-sites-selected-governance/SKILL.md` (plus `references/`) via `skills/list`, `skills/get`, `resources/read`, and `resources/directory/read` with cryptographic `sha256:...` digests and exact byte sizes.
   - The `skills/` directory follows the standard `SKILL.md` format and can also be uploaded directly as a portable Gemini / Workspace Studio / Claude / Copilot skill.
2. **Official MCP Apps Extension (`io.modelcontextprotocol/ui`, SEP-1865):**
   - Serves `ui://least-privilege-sharepoint-mcp/scope-auditor.html` (`text/html;profile=mcp-app`) via Dual-Delivery (`resources/read` + `open_sites_selected_scope_auditor` `EmbeddedResource` + `structuredContent`).
   - Built with zero `innerHTML` DOM sinks (`createElement` + `textContent` only), adaptive host theme variables (`ui/notifications/host-context-changed`), live `tools/call`, `ui/message`, and `ui/update-model-context`.
3. **Security Hardening Built-In:**
   - Secure-by-default Cloud Run IAM ingress (`--no-allow-unauthenticated` unless `ALLOW_UNAUTHENTICATED=true`), PKCE `S256` + `redirect_uri` + `refresh_token` verification, token/rightmost-IP rate limiting, and `0` npm advisories.

## Quick Verification & Cloud Run Deployment

```bash
corepack npm ci
./test_local.sh
./deploy.sh
```
