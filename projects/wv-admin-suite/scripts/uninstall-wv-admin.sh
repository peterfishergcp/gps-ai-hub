#!/usr/bin/env bash
# Zero-residue uninstaller for WV Admin Center (PF-WV-ADMIN)
set -euo pipefail
rm -rf "${HOME}/.gemini/config/plugins/wv-admin-center"
if [ "${1:-}" = "--purge-data" ]; then
  rm -rf "${HOME}/.gemini/antigravity/plugin_data/wv-admin"
fi
echo "Removed WV Admin Center. End-user plugins and personal skills were left untouched."
