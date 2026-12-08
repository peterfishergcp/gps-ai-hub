#!/usr/bin/env bash
# Opt-in tag-pinned installer for West Virginia Antigravity Admin Suite (PF-WV-ADMIN v1.3.0)
# Installs strictly inside ~/.gemini/config/plugins/wv-admin-center (zero system temp writes, zero mutable main downloads)
set -euo pipefail

REPO_REF="${WV_ADMIN_REF:-wv-admin-v1.3.0}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --ref)
      REPO_REF="${2:-}"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

if [[ ! "${REPO_REF}" =~ ^[a-zA-Z0-9._/-]{1,80}$ ]] || [[ "${REPO_REF}" == *".."* ]] || [[ "${REPO_REF}" == /* ]]; then
  echo "ERROR: Invalid release tag/ref: ${REPO_REF}" >&2
  exit 1
fi

CONFIG_ROOT="${HOME}/.gemini/config"
STAGE="${CONFIG_ROOT}/.install_stage_wv-admin-center"
PLUGINS_DIR="${CONFIG_ROOT}/plugins"
BASE_URL="https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${REPO_REF}/projects/wv-admin-suite/dist"
ZIP_URL="${BASE_URL}/wv-admin-suite.zip"
SHA_URL="${BASE_URL}/wv-admin-suite.zip.sha256"

mkdir -p "${PLUGINS_DIR}" "${STAGE}"
trap 'rm -rf "${STAGE}"' EXIT

echo "Downloading WV Admin Center archive (ref: ${REPO_REF})..."
curl --proto '=https' --tlsv1.2 -fsSL "${ZIP_URL}" -o "${STAGE}/suite.zip"
curl --proto '=https' --tlsv1.2 -fsSL "${SHA_URL}" -o "${STAGE}/suite.zip.sha256"

EXPECTED="$(awk '{print $1}' "${STAGE}/suite.zip.sha256" | tr 'A-F' 'a-f')"
ACTUAL="$( (command -v sha256sum >/dev/null && sha256sum "${STAGE}/suite.zip" || shasum -a 256 "${STAGE}/suite.zip") | awk '{print $1}' | tr 'A-F' 'a-f' )"
if [ -z "${EXPECTED}" ] || [ "${EXPECTED}" != "${ACTUAL}" ]; then
  echo "ERROR: SHA-256 verification failed! Expected ${EXPECTED}, got ${ACTUAL}" >&2
  exit 1
fi

unzip -qo "${STAGE}/suite.zip" -d "${STAGE}/unpacked"
rm -rf "${PLUGINS_DIR}/wv-admin-center"
cp -R "${STAGE}/unpacked/plugins/wv-admin-center" "${PLUGINS_DIR}/wv-admin-center"
echo "Installed WV Admin Center (PF-WV-ADMIN ref: ${REPO_REF}) cleanly into ${PLUGINS_DIR}/wv-admin-center."
