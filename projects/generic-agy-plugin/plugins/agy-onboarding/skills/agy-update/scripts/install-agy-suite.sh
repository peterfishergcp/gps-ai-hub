#!/usr/bin/env bash
# Fast (<2 second) Zero-Footprint installer & updater for the Public Sector Antigravity Suite (v2.0.12).
# Stages strictly inside ~/.gemini/config/.install_stage_$$ — zero /tmp or /private/tmp writes,
# zero home-directory clutter, zero local MCP subprocesses, and zero external runtime dependencies.
# Verifies SHA-256 integrity of downloaded bundles (fail-closed) and removes deprecated pre-v2.0.0
# plugins and credential directories (agy-connectors, agy-coordinator) on upgrade.

set -euo pipefail

SUITE_VERSION="2.0.12"
REPO_REF="agy-v2.0.12"
ZIP_URL=""
EXPECTED_SHA256=""
GIT_REPO_URL=""
GE_INSTANCE=""
OAUTH_CLIENT_ID=""
OAUTH_CLIENT_SECRET=""
TARGET_CONFIG_DIR="${HOME}/.gemini/config"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --zip-url)
      ZIP_URL="${2:-}"
      shift 2
      ;;
    --ref)
      REPO_REF="${2:-}"
      shift 2
      ;;
    --sha256)
      EXPECTED_SHA256="${2:-}"
      shift 2
      ;;
    --git-sparse)
      GIT_REPO_URL="${2:-}"
      shift 2
      ;;
    --ge-instance)
      GE_INSTANCE="${2:-}"
      shift 2
      ;;
    --oauth-client-id)
      OAUTH_CLIENT_ID="${2:-}"
      shift 2
      ;;
    --oauth-client-secret)
      OAUTH_CLIENT_SECRET="${2:-}"
      shift 2
      ;;
    --config-dir|--target-config-dir)
      TARGET_CONFIG_DIR="${2:-}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--ref <git-tag-or-sha>] [--zip-url <https-zip>] [--sha256 <64-hex>] [--git-sparse <https-git-repo>] [--config-dir <dir>]"
      exit 0
      ;;
    *)
      echo "Unknown flag: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! "${REPO_REF}" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "${REPO_REF}" == *".."* ]]; then
  echo "Error: Refusing invalid --ref value: ${REPO_REF}" >&2
  exit 1
fi
DEFAULT_ZIP_URL="https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/${REPO_REF}/projects/generic-agy-plugin/dist/generic-agy-plugin.zip"

SCRIPT_PATH="${BASH_SOURCE[0]:-}"
SUITE_ROOT=""
if [[ -n "${SCRIPT_PATH}" && -f "${SCRIPT_PATH}" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_PATH}")" && pwd)"
  SUITE_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
fi

PLUGINS_DEST="${TARGET_CONFIG_DIR}/plugins"
PLUGIN_DATA_DEST="${TARGET_CONFIG_DIR}/plugin_data"
MEM_DATA_DIR="${PLUGIN_DATA_DEST}/my-antigravity/memory"

mkdir -p -m 700 "${PLUGINS_DEST}" "${MEM_DATA_DIR}"
chmod 700 "${MEM_DATA_DIR}" 2>/dev/null || true

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print tolower($1)}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print tolower($1)}'
  else
    echo "Error: shasum or sha256sum is required to verify bundle integrity." >&2
    exit 1
  fi
}

verify_zip_sha256() {
  local zip_path="$1"
  local expected_hex
  expected_hex="$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]' | awk '{print $1}')"
  if [[ ! "${expected_hex}" =~ ^[0-9a-f]{64}$ ]]; then
    echo "Error: Refusing install — missing or malformed SHA-256 digest." >&2
    exit 1
  fi
  local actual_hex
  actual_hex="$(sha256_of "${zip_path}")"
  if [[ "${actual_hex}" != "${expected_hex}" ]]; then
    echo "Error: SHA-256 integrity mismatch for ${zip_path}!" >&2
    echo "  Expected: ${expected_hex}" >&2
    echo "  Actual:   ${actual_hex}" >&2
    exit 1
  fi
}

STAGE_DIR=""
cleanup() {
  if [[ -n "${STAGE_DIR}" && -d "${STAGE_DIR}" ]]; then
    rm -rf "${STAGE_DIR}"
  fi
}
trap cleanup EXIT

init_stage_dir() {
  if [[ -z "${STAGE_DIR}" ]]; then
    STAGE_DIR="${TARGET_CONFIG_DIR}/.install_stage_$$"
    rm -rf "${STAGE_DIR}"
    mkdir -p -m 700 "${STAGE_DIR}"
  fi
}

validate_and_extract_zip() {
  local zip_path="$1"
  local dest_dir="$2"
  if command -v unzip >/dev/null 2>&1; then
    local entries
    entries="$(unzip -Z1 "${zip_path}")"
    while IFS= read -r entry; do
      [[ -z "${entry}" ]] && continue
      if [[ "${entry}" == /* || "${entry}" == *".."* || "${entry}" == *"\\"* ]]; then
        echo "Error: Blocked unsafe archive entry in ZIP: ${entry}" >&2
        exit 1
      fi
    done <<< "${entries}"
    unzip -q -o "${zip_path}" -d "${dest_dir}"
  else
    echo "Error: 'unzip' is required to extract ${zip_path}." >&2
    exit 1
  fi
}

# Default to pinned HTTPS pre-built ZIP (verified fail-closed via .zip.sha256) when run outside a real local checkout.
# Guard against staging one level inside TARGET_CONFIG_DIR (e.g. ~/.gemini/config/.install_stage_dl/), where
# SUITE_ROOT would otherwise resolve to ~/.gemini/config and falsely match the already-installed plugins/ folder.
RESOLVED_TARGET_DIR="$(cd "${TARGET_CONFIG_DIR}" 2>/dev/null && pwd || printf '%s' "${TARGET_CONFIG_DIR}")"
IS_LOCAL_CHECKOUT=0
if [[ -n "${SUITE_ROOT}" && "${SUITE_ROOT}" != "${RESOLVED_TARGET_DIR}" && -f "${SUITE_ROOT}/version-manifest.json" && ( -d "${SUITE_ROOT}/plugins/agy-onboarding" || -f "${SUITE_ROOT}/dist/generic-agy-plugin.zip" ) ]]; then
  IS_LOCAL_CHECKOUT=1
fi
if [[ -z "${ZIP_URL}" && -z "${GIT_REPO_URL}" && "${IS_LOCAL_CHECKOUT}" -eq 0 ]]; then
  ZIP_URL="${DEFAULT_ZIP_URL}"
fi

SOURCE_SUITE_DIR=""

if [[ -n "${ZIP_URL}" ]]; then
  if [[ "${ZIP_URL}" != https://* ]]; then
    echo "Error: --zip-url must start with https://" >&2
    exit 1
  fi
  init_stage_dir
  ZIP_FILE="${STAGE_DIR}/generic-agy-plugin.zip"
  EXTRACT_DIR="${STAGE_DIR}/extracted"
  mkdir -p -m 700 "${EXTRACT_DIR}"
  echo "Downloading Generic AGY Plugin Suite v${SUITE_VERSION} (${REPO_REF}, <700 KB)..."
  curl -fsSL "${ZIP_URL}" -o "${ZIP_FILE}"
  if [[ -z "${EXPECTED_SHA256}" ]]; then
    curl -fsSL "${ZIP_URL}.sha256" -o "${ZIP_FILE}.sha256"
    EXPECTED_SHA256="$(awk '{print $1}' "${ZIP_FILE}.sha256")"
  fi
  verify_zip_sha256 "${ZIP_FILE}" "${EXPECTED_SHA256}"
  validate_and_extract_zip "${ZIP_FILE}" "${EXTRACT_DIR}"
  if [[ -d "${EXTRACT_DIR}/plugins" ]]; then
    SOURCE_SUITE_DIR="${EXTRACT_DIR}"
  else
    FIRST_SUB="$(find "${EXTRACT_DIR}" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
    SOURCE_SUITE_DIR="${FIRST_SUB}"
  fi
elif [[ -n "${GIT_REPO_URL}" ]]; then
  if [[ "${GIT_REPO_URL}" != https://* ]]; then
    echo "Error: --git-sparse URL must start with https://" >&2
    exit 1
  fi
  init_stage_dir
  REPO_DIR="${STAGE_DIR}/repo"
  echo "Fetching projects/generic-agy-plugin via fast git sparse-checkout..."
  git clone --depth 1 --filter=blob:none --sparse "${GIT_REPO_URL}" "${REPO_DIR}" >/dev/null
  git -C "${REPO_DIR}" sparse-checkout set projects/generic-agy-plugin >/dev/null
  SOURCE_SUITE_DIR="${REPO_DIR}/projects/generic-agy-plugin"
elif [[ "${IS_LOCAL_CHECKOUT}" -eq 1 && -d "${SUITE_ROOT}/plugins" ]]; then
  SOURCE_SUITE_DIR="${SUITE_ROOT}"
elif [[ "${IS_LOCAL_CHECKOUT}" -eq 1 && -f "${SUITE_ROOT}/dist/generic-agy-plugin.zip" ]]; then
  init_stage_dir
  EXTRACT_DIR="${STAGE_DIR}/extracted"
  mkdir -p -m 700 "${EXTRACT_DIR}"
  if [[ -z "${EXPECTED_SHA256}" && -f "${SUITE_ROOT}/dist/generic-agy-plugin.zip.sha256" ]]; then
    EXPECTED_SHA256="$(awk '{print $1}' "${SUITE_ROOT}/dist/generic-agy-plugin.zip.sha256")"
  fi
  if [[ -n "${EXPECTED_SHA256}" ]]; then
    verify_zip_sha256 "${SUITE_ROOT}/dist/generic-agy-plugin.zip" "${EXPECTED_SHA256}"
  fi
  validate_and_extract_zip "${SUITE_ROOT}/dist/generic-agy-plugin.zip" "${EXTRACT_DIR}"
  SOURCE_SUITE_DIR="${EXTRACT_DIR}"
fi

if [[ -z "${SOURCE_SUITE_DIR}" || ! -d "${SOURCE_SUITE_DIR}/plugins" ]]; then
  echo "Error: Could not find plugins/ directory to install." >&2
  exit 1
fi

# Protect any stock SKILL.md that the user customized locally before upgrading plugin folders
PERSONAL_SKILLS_DIR="${TARGET_CONFIG_DIR}/skills"
BASELINE_JSON="${TARGET_CONFIG_DIR}/plugin_data/agy-onboarding/baseline-hashes.json"

if [[ -f "${BASELINE_JSON}" && -d "${PLUGINS_DEST}" ]]; then
  for new_pdir in "${SOURCE_SUITE_DIR}/plugins"/*; do
    [[ -d "${new_pdir}/skills" ]] || continue
    pname="$(basename "${new_pdir}")"
    for new_sdir in "${new_pdir}/skills"/*; do
      [[ -d "${new_sdir}" ]] || continue
      sid="$(basename "${new_sdir}")"
      old_sdir="${PLUGINS_DEST}/${pname}/skills/${sid}"
      old_md="${old_sdir}/SKILL.md"
      [[ -f "${old_md}" && ! -L "${old_md}" ]] || continue
      new_md="${new_sdir}/SKILL.md"
      [[ -f "${new_md}" ]] || continue
      old_sha="$(sha256_of "${old_md}")"
      new_sha="$(sha256_of "${new_md}")"
      if [[ -n "${old_sha}" && "${old_sha}" != "${new_sha}" ]] && ! grep -q "${old_sha}" "${BASELINE_JSON}" 2>/dev/null; then
        mkdir -p -m 700 "${PERSONAL_SKILLS_DIR}"
        chmod 700 "${PERSONAL_SKILLS_DIR}" 2>/dev/null || true
        backup_slug="${sid}-saved"
        if [[ -d "${PERSONAL_SKILLS_DIR}/${backup_slug}" ]]; then
          backup_slug="${sid}-saved-$(date -u +%Y%m%d%H%M%S)"
        fi
        cp -R "${old_sdir}" "${PERSONAL_SKILLS_DIR}/${backup_slug}"
        ts_now="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
        cat > "${PERSONAL_SKILLS_DIR}/${backup_slug}/.agy-skill-meta.json" <<METAEOF
{
  "slug": "${backup_slug}",
  "forkedFrom": "${sid}",
  "sourcePlugin": "${pname}",
  "mode": "copy",
  "title": "${sid} (Saved Local Edits)",
  "subtitle": "Auto-preserved local edits before plugin upgrade",
  "seedPrompt": "/${backup_slug} Run my customized workflow.",
  "createdAt": "${ts_now}",
  "updatedAt": "${ts_now}"
}
METAEOF
        echo "Protected your local edits to /${sid} -> ${PERSONAL_SKILLS_DIR}/${backup_slug}/"
      fi
    done
  done
fi

# Clean up deprecated plugins AND their retired credential directories from pre-v2.0.0 installs
for legacy_p in agy-connectors agy-coordinator; do
  rm -rf "${PLUGINS_DEST:?}/${legacy_p}"
  rm -rf "${PLUGIN_DATA_DEST:?}/${legacy_p}"
done

INSTALLED=()
for pdir in "${SOURCE_SUITE_DIR}/plugins"/*; do
  [[ -d "${pdir}" && ! -L "${pdir}" ]] || continue
  pname="$(basename "${pdir}")"
  [[ "${pname}" == .* ]] && continue
  [[ -f "${pdir}/plugin.json" ]] || continue
  if find "${pdir}" -type l | grep -q .; then
    echo "Error: Refusing symlink inside plugin ${pname}" >&2
    exit 1
  fi
  rm -rf "${PLUGINS_DEST:?}/${pname}"
  cp -R "${pdir}" "${PLUGINS_DEST}/${pname}"
  INSTALLED+=("${pname}")
done
echo "Installed ${#INSTALLED[@]} zero-footprint AGY plugins (v${SUITE_VERSION}) to ${PLUGINS_DEST}: ${INSTALLED[*]}"

# Restart running AGY sidecars cleanly so upgraded UI/API code loads immediately
restart_agy_sidecars() {
  if command -v pkill >/dev/null 2>&1; then
    pkill -f "[a]gy-sidecar=" 2>/dev/null || true
    pkill -f "[c]oordinator-ui/main.mjs" 2>/dev/null || true
  fi
  # Also catch pre-v2.0.0 sidecars invoked as `node ... main.mjs` whose CWD is inside ${PLUGINS_DEST}/agy-*
  if command -v pgrep >/dev/null 2>&1; then
    local pid cwd_path
    for pid in $(pgrep -f "main\.mjs" 2>/dev/null || true); do
      cwd_path=""
      if [[ -L "/proc/${pid}/cwd" ]]; then
        cwd_path="$(readlink "/proc/${pid}/cwd" 2>/dev/null || true)"
      elif command -v lsof >/dev/null 2>&1; then
        cwd_path="$(lsof -a -p "${pid}" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1 || true)"
      fi
      case "${cwd_path}" in
        "${PLUGINS_DEST}"/agy-*)
          kill "${pid}" 2>/dev/null || true
          ;;
      esac
    done
  fi
}
restart_agy_sidecars || true

echo "Ready! Open Google Antigravity -> Plugins -> My Hub, Skills (with Ask Clawy), or Preview (or run /agy-onboard) to begin."
