# WorkIQ MCP + Azure RMS / Purview Encryption Verifier v2.0

> **Disclaimer:** This is NOT an official Google product or officially supported Google software. This repository contains demo and reference code provided as-is, without warranty or support, and is not intended for production use. Review, test, and adapt it to your own security, compliance, and operational requirements before using any part of it. Provided under the Apache License 2.0.

**Creator & Maintainer:** Peter Fisher ([github.com/peterfishergcp](https://github.com/peterfishergcp))

Includes MFA-compatible MSAL v2.0 verification scripts (`verify_azure_rms_templates.py`, `test_purview_encryption_and_workiq.py`, `test_soc_purview_block.py`), a portable SEP-2640 skill (`skills/workiq-purview-rms-verification/SKILL.md`), and `generate_rms_audit_app.py` to generate a standalone SEP-1865 `text/html;profile=mcp-app` encryption posture dashboard.

```bash
./test_local.sh
```
