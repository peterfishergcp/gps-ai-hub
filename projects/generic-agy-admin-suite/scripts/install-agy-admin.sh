#!/usr/bin/env bash
# Opt-in installer for Public Sector Antigravity Admin Suite (PF-AGY-ADMIN) - installs strictly inside ~/.gemini/config/ (zero system temp writes)
set -euo pipefail

CONFIG_ROOT="${HOME}/.gemini/config"
STAGE="${CONFIG_ROOT}/.install_stage_agy-admin-center"
PLUGINS_DIR="${CONFIG_ROOT}/plugins"
ZIP_URL="${AGY_ADMIN_ZIP_URL:-https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite/dist/generic-agy-admin-suite.zip}"
SHA_URL="${AGY_ADMIN_SHA_URL:-https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite/dist/generic-agy-admin-suite.zip.sha256}"

mkdir -p "${PLUGINS_DIR}" "${STAGE}"
trap 'rm -rf "${STAGE}"' EXIT

echo "Downloading AGY Admin Center archive..."
curl -fsSL "${ZIP_URL}" -o "${STAGE}/suite.zip"
curl -fsSL "${SHA_URL}" -o "${STAGE}/suite.zip.sha256"

EXPECTED="$(awk '{print $1}' "${STAGE}/suite.zip.sha256")"
ACTUAL="$( (command -v sha256sum >/dev/null && sha256sum "${STAGE}/suite.zip" || shasum -a 256 "${STAGE}/suite.zip") | awk '{print $1}' )"
if [ "${EXPECTED}" != "${ACTUAL}" ]; then
  echo "ERROR: SHA-256 verification failed! Expected ${EXPECTED}, got ${ACTUAL}" >&2
  exit 1
fi

unzip -qo "${STAGE}/suite.zip" -d "${STAGE}/unpacked"
rm -rf "${PLUGINS_DIR}/agy-admin-center"
cp -R "${STAGE}/unpacked/plugins/agy-admin-center" "${PLUGINS_DIR}/agy-admin-center"
echo "Installed AGY Admin Center (PF-AGY-ADMIN) cleanly into ${PLUGINS_DIR}/agy-admin-center."
