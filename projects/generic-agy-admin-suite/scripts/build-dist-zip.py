#!/usr/bin/env python3
"""Build generic-agy-admin-suite.zip, SHA-256 digest, and per-file version-manifest.json."""
import hashlib, json, zipfile
from datetime import datetime, timezone
from pathlib import Path

SUITE_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = SUITE_ROOT / "dist"
ZIP_PATH = DIST_DIR / "generic-agy-admin-suite.zip"
SHA_PATH = DIST_DIR / "generic-agy-admin-suite.zip.sha256"
MANIFEST_PATH = SUITE_ROOT / "version-manifest.json"
VERSION = "1.6.1"
RELEASE_TAG = "agy-admin-v1.6.1"


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def update_manifest() -> None:
    plugin_root = SUITE_ROOT / "plugins" / "agy-admin-center"
    skill_manifest = {}
    for skill_dir in sorted((plugin_root / "skills").iterdir()):
        if not skill_dir.is_dir():
            continue
        files = {}
        for f in sorted(skill_dir.rglob("*")):
            if f.is_file():
                files[f.relative_to(skill_dir).as_posix()] = sha256_file(f)
        skill_manifest[skill_dir.name] = {
            "plugin": "agy-admin-center",
            "skill": skill_dir.name,
            "files": files,
        }
    sidecar_manifest = {}
    for sc_dir in sorted((plugin_root / "sidecars").iterdir()):
        if not sc_dir.is_dir():
            continue
        files = {}
        for f in sorted(sc_dir.rglob("*")):
            if f.is_file():
                files[f.relative_to(sc_dir).as_posix()] = sha256_file(f)
        sidecar_manifest[sc_dir.name] = {
            "plugin": "agy-admin-center",
            "sidecar": sc_dir.name,
            "files": files,
        }
    plugin_root_manifest = {
        "README.md": sha256_file(plugin_root / "README.md"),
        "plugin.json": sha256_file(plugin_root / "plugin.json"),
    }
    manifest = {
        "suite": "generic-agy-admin-suite",
        "suiteVersion": VERSION,
        "releaseTag": RELEASE_TAG,
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "provenance": {
            "creator": "Peter Fisher",
            "watermarkId": "PF-AGY-ADMIN",
            "repository": "https://github.com/peterfishergcp/gps-ai-hub",
        },
        "pluginRootManifest": plugin_root_manifest,
        "skillManifest": skill_manifest,
        "sidecarManifest": sidecar_manifest,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    update_manifest()
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for base in ["plugins", "README.md", "version-manifest.json", "admin-announcements.json"]:
            p = SUITE_ROOT / base
            if p.is_file():
                zf.write(p, p.relative_to(SUITE_ROOT).as_posix())
            elif p.is_dir():
                for f in sorted(p.rglob("*")):
                    if f.is_file():
                        zf.write(f, f.relative_to(SUITE_ROOT).as_posix())
    digest = sha256_file(ZIP_PATH)
    SHA_PATH.write_text(f"{digest}  generic-agy-admin-suite.zip\n", encoding="utf-8")
    print(f"Built {ZIP_PATH.name} ({ZIP_PATH.stat().st_size} bytes) sha256={digest[:16]}...")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
