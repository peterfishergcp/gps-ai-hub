#!/usr/bin/env bash
# Zero-residue uninstaller for AGY Admin Center (PF-AGY-ADMIN)
set -euo pipefail
rm -rf "${HOME}/.gemini/config/plugins/agy-admin-center"
if [ "${1:-}" = "--purge-data" ]; then
  rm -rf "${HOME}/.gemini/antigravity/plugin_data/agy-admin"
fi
echo "Removed AGY Admin Center. End-user plugins and personal skills were left untouched."
