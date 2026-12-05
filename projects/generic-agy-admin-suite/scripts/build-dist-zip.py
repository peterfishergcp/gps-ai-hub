#!/usr/bin/env python3
"""Builds dist/generic-agy-admin-suite.zip and updates SHA-256 digests in version-manifest.json."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import zipfile


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def update_manifest(suite_root: Path) -> None:
    manifest_path = suite_root / "version-manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8").lstrip("\ufeff")) if manifest_path.exists() else {}
    suite_version = str(manifest.get("suiteVersion") or "1.0.0").strip()
    plugins_dir = suite_root / "plugins"

    skill_manifest = {}
    sidecar_manifest = {}

    for plugin_dir in sorted(p for p in plugins_dir.iterdir() if p.is_dir() and not p.name.startswith(".")):
        pj_path = plugin_dir / "plugin.json"
        if pj_path.is_file():
            pj = json.loads(pj_path.read_text(encoding="utf-8").lstrip("\ufeff"))
            if pj.get("version") != suite_version:
                pj["version"] = suite_version
                pj_path.write_text(json.dumps(pj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        skills_dir = plugin_dir / "skills"
        if skills_dir.is_dir():
            for sdir in sorted(p for p in skills_dir.iterdir() if p.is_dir()):
                files = {}
                for f in sorted(x for x in sdir.rglob("*") if x.is_file()):
                    files[f.relative_to(sdir).as_posix()] = sha256_file(f)
                tree_h = hashlib.sha256("|".join(f"{k}:{v}" for k, v in sorted(files.items())).encode()).hexdigest()[:16]
                skill_manifest[sdir.name] = {
                    "plugin": plugin_dir.name,
                    "skill": sdir.name,
                    "treeSha256": tree_h,
                    "files": files,
                }

        sidecars_dir = plugin_dir / "sidecars"
        if sidecars_dir.is_dir():
            for scdir in sorted(p for p in sidecars_dir.iterdir() if p.is_dir()):
                files = {}
                for f in sorted(x for x in scdir.rglob("*") if x.is_file()):
                    files[f.relative_to(scdir).as_posix()] = sha256_file(f)
                tree_h = hashlib.sha256("|".join(f"{k}:{v}" for k, v in sorted(files.items())).encode()).hexdigest()[:16]
                sidecar_manifest[scdir.name] = {
                    "plugin": plugin_dir.name,
                    "sidecar": scdir.name,
                    "treeSha256": tree_h,
                    "files": files,
                }

    manifest["suiteVersion"] = suite_version
    manifest["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest["skillCount"] = len(skill_manifest)
    manifest["provenance"] = {
        "creator": "Peter Fisher",
        "handle": "peterfishergcp",
        "repository": "https://github.com/peterfishergcp/gps-ai-hub",
        "homepage": "https://github.com/peterfishergcp/gps-ai-hub/tree/main/projects/generic-agy-admin-suite",
        "license": "Apache-2.0",
        "watermarkId": "PF-AGY-ADMIN",
    }
    manifest["skillManifest"] = skill_manifest
    manifest["sidecarManifest"] = sidecar_manifest
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    suite_root = Path(__file__).resolve().parent.parent
    update_manifest(suite_root)
    dist_dir = suite_root / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    out_zip = dist_dir / "generic-agy-admin-suite.zip"
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_root in ["plugins", "version-manifest.json", "README.md"]:
            target = suite_root / rel_root
            if target.is_file():
                zf.write(target, rel_root)
            elif target.is_dir():
                for f in sorted(x for x in target.rglob("*") if x.is_file()):
                    zf.write(f, f.relative_to(suite_root).as_posix())
    digest = sha256_file(out_zip)
    (dist_dir / "generic-agy-admin-suite.zip.sha256").write_text(f"{digest}  generic-agy-admin-suite.zip\n", encoding="utf-8")
    print(f"Built {out_zip} ({out_zip.stat().st_size / 1024:.1f} KB) sha256={digest[:16]}...")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
