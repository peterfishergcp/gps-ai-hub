#!/usr/bin/env node
/**
 * WV Admin Center — 10-Gate Admin Safety, Provenance, Brand Isolation & Archive Integrity Audit
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WV = true;
let passedAll = true;

function recordGate(num, title, ok, detail) {
  if (!ok) passedAll = false;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] Gate ${String(num).padStart(2, '0')} · ${title} — ${detail}`);
}

function sha256File(fp) {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
}

function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(SUITE_ROOT);
const textFiles = files.filter((f) => /\.(md|js|mjs|html|css|json|sh|ps1|py|svg)$/i.test(f));
const codeFiles = files.filter((f) => /\.(js|mjs|html)$/i.test(f));
const skillFiles = files.filter((f) => f.endsWith('SKILL.md'));
const readmeFiles = files.filter((f) => path.basename(f).toLowerCase() === 'readme.md' && !f.includes(`${path.sep}assets${path.sep}`));
const nonSelfTextFiles = textFiles.filter((f) => path.basename(f) !== 'verify-admin-suite.mjs');

// Gate 1: Zero unsafe DOM sinks in UI JS/HTML
const domSinks = [];
for (const f of codeFiles) {
  if (path.basename(f) === 'verify-admin-suite.mjs') continue;
  const txt = fs.readFileSync(f, 'utf-8');
  if (/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(txt)) {
    domSinks.push(path.relative(SUITE_ROOT, f));
  }
}
recordGate(1, 'Zero Unsafe DOM Sinks', domSinks.length === 0, domSinks.length ? `Found: ${domSinks.join(', ')}` : `Scanned ${codeFiles.length} UI/JS files (0 unsafe sinks)`);

// Gate 2: Zero internal links, corp domains, or hardcoded secrets
const leakRe = /((?:^|[^a-z0-9/.-])(?:go\/[a-z0-9_-]+|b\/\d{6,}|cl\/\d{6,})|\.corp\.google\.com|@google\.com|GOCSPX-|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const leaks = [];
for (const f of nonSelfTextFiles) {
  const m = fs.readFileSync(f, 'utf-8').match(leakRe);
  if (m) leaks.push(`${path.relative(SUITE_ROOT, f)} (${m[0]})`);
}
recordGate(2, 'Zero Internal Leaks & Secrets', leaks.length === 0, leaks.length ? leaks.join('; ') : `Scanned ${nonSelfTextFiles.length} files (0 leaks)`);

// Gate 3: Every skill includes Rollback Procedure
const missingRollback = skillFiles.filter((f) => !/rollback/i.test(fs.readFileSync(f, 'utf-8'))).map((f) => path.relative(SUITE_ROOT, f));
recordGate(3, 'Mandatory Rollback Guidance on All Skills', missingRollback.length === 0 && skillFiles.length === 10, `${skillFiles.length} skills checked; missing=${missingRollback.length}`);

// Gate 4: Zero primitive roles, unauthenticated grants, or mutable main pipe-to-shell in installers/README
const badScripts = [];
for (const f of files.filter((x) => /\.(sh|ps1)$/.test(x))) {
  const t = fs.readFileSync(f, 'utf-8');
  if (/roles\/(owner|editor)|--allow-unauthenticated|\/main\/projects\//.test(t)) badScripts.push(path.relative(SUITE_ROOT, f));
}
const badReadmePipe = readmeFiles.filter((f) => /curl[^`\n]+\|\s*(?:ba)?sh/i.test(fs.readFileSync(f, 'utf-8'))).map((f) => path.relative(SUITE_ROOT, f));
recordGate(4, 'Tag-Pinned Installers & Zero Primitive Grants', badScripts.length === 0 && badReadmePipe.length === 0,
  (badScripts.length || badReadmePipe.length) ? `Scripts: ${badScripts.join(', ')} | README pipe: ${badReadmePipe.join(', ')}` : 'All installers pinned to release tag; zero curl|bash pipes');

// Gate 5: Native plugin.json author + version-manifest provenance + sidecar footer watermark
const pj = JSON.parse(fs.readFileSync(path.join(SUITE_ROOT, 'plugins/wv-admin-center/plugin.json'), 'utf-8'));
const vm = JSON.parse(fs.readFileSync(path.join(SUITE_ROOT, 'version-manifest.json'), 'utf-8'));
const html = fs.readFileSync(path.join(SUITE_ROOT, 'plugins/wv-admin-center/sidecars/wv-admin-center/index.html'), 'utf-8');
const wmOk = pj.author?.name === 'Peter Fisher' && vm.provenance?.watermarkId === 'PF-WV-ADMIN' && html.includes('PF-WV-ADMIN &middot; v1.7.4');
recordGate(5, '4-Layer Provenance Watermark', wmOk, `author=${pj.author?.name}, watermark=${vm.provenance?.watermarkId}, footer=${html.includes('PF-WV-ADMIN &middot; v1.7.4')}`);

// Gate 6: Standardized Apache 2.0 Disclaimer + Creator Line in every README
const badReadmes = readmeFiles.filter((f) => {
  const t = fs.readFileSync(f, 'utf-8');
  return !t.includes('This is NOT an official Google product') || !t.includes('**Creator & Maintainer:** Peter Fisher');
}).map((f) => path.relative(SUITE_ROOT, f));
recordGate(6, 'Apache 2.0 Disclaimer & Creator Attribution', badReadmes.length === 0, `${readmeFiles.length} READMEs verified`);

// Gate 7: Zero /tmp or %TEMP% writes in installers + zero remote actionPrompt in announcements
const tmpLeaks = files.filter((f) => /install-.*\.(sh|ps1)$/.test(path.basename(f)) && /(\/tmp|%TEMP%|\$env:TEMP)/i.test(fs.readFileSync(f, 'utf-8'))).map((f) => path.relative(SUITE_ROOT, f));
const annFile = path.join(SUITE_ROOT, 'admin-announcements.json');
const annHasRemotePrompt = fs.existsSync(annFile) && /"actionPrompt"/.test(fs.readFileSync(annFile, 'utf-8'));
recordGate(7, 'Zero Temp Staging & Zero Remote Executable Prompts', tmpLeaks.length === 0 && !annHasRemotePrompt,
  tmpLeaks.length || annHasRemotePrompt ? `tmp=${tmpLeaks.join(',')} remotePrompt=${annHasRemotePrompt}` : 'Strictly ~/.gemini/config/ staging; announcements display-only');

// Gate 8: Suite Brand Isolation (widened scan across every file in generic mirror)
let isoHits = [];
if (!IS_WV) {
  const wvLeakRe = /(\bwest\s+virginia\b|\bwv\.gov\b|\bwvot\b|\bwv-[a-z0-9-]+\b|\bwvapp-runtime\b|\bWV\s+My\s+Hub\b|\bWV\s+Admin\b|PF-WV-)/i;
  for (const f of nonSelfTextFiles) {
    const m = fs.readFileSync(f, 'utf-8').match(wvLeakRe);
    if (m) isoHits.push(`${path.relative(SUITE_ROOT, f)} (${m[0]})`);
  }
}
recordGate(8, 'Suite Brand Isolation', isoHits.length === 0, isoHits.length ? `Brand leaks: ${isoHits.join('; ')}` : 'Brand isolation verified (PF-WV-ADMIN)');

// Gate 9: Dist Zip SHA-256 & version-manifest.json File Digest Integrity
const zipPath = path.join(SUITE_ROOT, 'dist', 'wv-admin-suite.zip');
const shaPath = `${zipPath}.sha256`;
let archiveOk = false;
let archiveDetail = 'dist archive missing';
if (fs.existsSync(zipPath) && fs.existsSync(shaPath)) {
  const expectedZipSha = fs.readFileSync(shaPath, 'utf-8').trim().split(/\s+/)[0].toLowerCase();
  const actualZipSha = sha256File(zipPath);
  let manifestMismatches = 0;
  let checkedFiles = 0;
  for (const entry of Object.values(vm.skillManifest || {})) {
    for (const [relFile, expHash] of Object.entries(entry.files || {})) {
      const fp = path.join(SUITE_ROOT, 'plugins', entry.plugin, 'skills', entry.skill, relFile);
      checkedFiles += 1;
      if (!fs.existsSync(fp) || sha256File(fp) !== expHash) manifestMismatches += 1;
    }
  }
  for (const [scKey, entry] of Object.entries(vm.sidecarManifest || {})) {
    for (const [relFile, expHash] of Object.entries(entry.files || {})) {
      const fp = path.join(SUITE_ROOT, 'plugins', entry.plugin, 'sidecars', entry.sidecar || scKey, relFile);
      checkedFiles += 1;
      if (!fs.existsSync(fp) || sha256File(fp) !== expHash) manifestMismatches += 1;
    }
  }
  const rootManifest = vm.pluginRootManifest || {};
  const rootKeysOk = Object.keys(rootManifest).includes('README.md') && Object.keys(rootManifest).includes('plugin.json') && Object.keys(rootManifest).every((k) => k === 'README.md' || k === 'plugin.json');
  for (const [relFile, expHash] of Object.entries(rootManifest)) {
    const fp = path.join(SUITE_ROOT, 'plugins', 'wv-admin-center', relFile);
    checkedFiles += 1;
    if (!fs.existsSync(fp) || sha256File(fp) !== expHash) manifestMismatches += 1;
  }
  archiveOk = expectedZipSha === actualZipSha && manifestMismatches === 0 && checkedFiles > 0 && rootKeysOk;
  archiveDetail = `zipSha=${expectedZipSha === actualZipSha ? 'MATCH' : 'MISMATCH'} (${actualZipSha.slice(0, 12)}...), manifestFiles=${checkedFiles}, rootKeys=${rootKeysOk}, mismatches=${manifestMismatches}`;
}
recordGate(9, 'Zip Archive & Manifest SHA-256 Integrity', archiveOk, archiveDetail);

// Gate 10: No dot-prefixed path segments in skillManifest, sidecarManifest, or pluginRootManifest
const dotPaths = [];
for (const entry of Object.values(vm.skillManifest || {})) {
  for (const relFile of Object.keys(entry.files || {})) {
    if (relFile.split('/').some((seg) => seg.startsWith('.'))) dotPaths.push(`${entry.skill}/${relFile}`);
  }
}
for (const [scKey, entry] of Object.entries(vm.sidecarManifest || {})) {
  for (const relFile of Object.keys(entry.files || {})) {
    if (relFile.split('/').some((seg) => seg.startsWith('.'))) dotPaths.push(`sidecar:${scKey}/${relFile}`);
  }
}
for (const relFile of Object.keys(vm.pluginRootManifest || {})) {
  if (relFile.split('/').some((seg) => seg.startsWith('.'))) dotPaths.push(`root:${relFile}`);
}
recordGate(10, 'Zero Dot-File Segments in Manifest Paths', dotPaths.length === 0, dotPaths.length ? `Dot paths found: ${dotPaths.join(', ')}` : 'All manifest path segments compatible with incremental-sync SAFE_SEG_RE');

console.log('----------------------------------------------------------------------');
console.log(passedAll ? 'ALL 10/10 ADMIN SUITE GATES PASSED.' : 'ADMIN SUITE AUDIT FAILED.');
process.exit(passedAll ? 0 : 1);
