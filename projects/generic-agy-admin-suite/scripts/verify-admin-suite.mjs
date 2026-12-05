#!/usr/bin/env node
/**
 * AGY Admin Center — 8-Gate Admin Safety, Provenance & Scrub Audit
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passedAll = true;
const results = [];

function recordGate(num, title, ok, detail) {
  results.push({ num, title, ok, detail });
  if (!ok) passedAll = false;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] Gate ${String(num).padStart(2, '0')} · ${title} — ${detail}`);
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
const textFiles = files.filter((f) => /\.(md|js|mjs|html|css|json|sh|ps1|py)$/i.test(f));
const codeFiles = files.filter((f) => /\.(js|mjs|html)$/i.test(f));
const skillFiles = files.filter((f) => f.endsWith('SKILL.md'));
const readmeFiles = files.filter((f) => path.basename(f).toLowerCase() === 'readme.md');
const allText = textFiles.filter((f) => path.basename(f) !== 'verify-admin-suite.mjs').map((f) => fs.readFileSync(f, 'utf-8')).join('\n');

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
for (const f of textFiles) {
  if (path.basename(f) === 'verify-admin-suite.mjs') continue;
  const m = fs.readFileSync(f, 'utf-8').match(leakRe);
  if (m) leaks.push(`${path.relative(SUITE_ROOT, f)} (${m[0]})`);
}
recordGate(2, 'Zero Internal Leaks & Secrets', leaks.length === 0, leaks.length ? leaks.join('; ') : `Scanned ${textFiles.length} files (0 leaks)`);

// Gate 3: Every skill includes Rollback Procedure
const missingRollback = skillFiles.filter((f) => !/rollback/i.test(fs.readFileSync(f, 'utf-8'))).map((f) => path.relative(SUITE_ROOT, f));
recordGate(3, 'Mandatory Rollback Guidance on All Skills', missingRollback.length === 0 && skillFiles.length === 7, `${skillFiles.length} skills checked; missing=${missingRollback.length}`);

// Gate 4: Zero roles/owner or --allow-unauthenticated grants in installer/code
const badIam = [];
for (const f of files.filter((x) => /\.(sh|ps1)$/.test(x))) {
  const t = fs.readFileSync(f, 'utf-8');
  if (/roles\/(owner|editor)|--allow-unauthenticated/.test(t)) badIam.push(path.relative(SUITE_ROOT, f));
}
recordGate(4, 'Zero Primitive Roles or Unauthenticated Grants in Scripts', badIam.length === 0, badIam.length ? badIam.join(', ') : 'All installers & scripts clean');

// Gate 5: Native plugin.json author + version-manifest provenance + sidecar footer watermark
const pj = JSON.parse(fs.readFileSync(path.join(SUITE_ROOT, 'plugins/agy-admin-center/plugin.json'), 'utf-8'));
const vm = JSON.parse(fs.readFileSync(path.join(SUITE_ROOT, 'version-manifest.json'), 'utf-8'));
const html = fs.readFileSync(path.join(SUITE_ROOT, 'plugins/agy-admin-center/sidecars/agy-admin-center/index.html'), 'utf-8');
const wmOk = pj.author?.name === 'Peter Fisher' && vm.provenance?.watermarkId === 'PF-AGY-ADMIN' && html.includes('PF-AGY-ADMIN &middot; v1.1.1');
recordGate(5, '4-Layer Provenance Watermark', wmOk, `author=${pj.author?.name}, watermark=${vm.provenance?.watermarkId}, footer=${html.includes('PF-AGY-ADMIN &middot; v1.1.1')}`);

// Gate 6: Standardized Apache 2.0 Disclaimer + Creator Line in every README
const badReadmes = readmeFiles.filter((f) => {
  const t = fs.readFileSync(f, 'utf-8');
  return !t.includes('This is NOT an official Google product') || !t.includes('**Creator & Maintainer:** Peter Fisher');
}).map((f) => path.relative(SUITE_ROOT, f));
recordGate(6, 'Apache 2.0 Disclaimer & Creator Attribution', badReadmes.length === 0, `${readmeFiles.length} READMEs verified`);

// Gate 7: Zero /tmp or %TEMP% writes in installers
const tmpLeaks = files.filter((f) => /install-.*\.(sh|ps1)$/.test(path.basename(f)) && /(\/tmp|%TEMP%|\$env:TEMP)/i.test(fs.readFileSync(f, 'utf-8'))).map((f) => path.relative(SUITE_ROOT, f));
recordGate(7, 'Zero /tmp Writes in Installers', tmpLeaks.length === 0, tmpLeaks.length ? tmpLeaks.join(', ') : 'Strictly scoped to ~/.gemini/config/');

// Gate 8: Suite Isolation (zero WV leaks in generic mirror)
const isoOk = !/\b(west\s+virginia|wv\.gov|wvot|wv-admin|wvapp-runtime|PF-WV-)\b/i.test(allText);
recordGate(8, 'Suite Brand Isolation', isoOk, isoOk ? 'Brand isolation verified (PF-AGY-ADMIN)' : 'Detected cross-suite brand leak');

console.log('----------------------------------------------------------------------');
console.log(passedAll ? 'ALL 8/8 ADMIN SUITE GATES PASSED.' : 'ADMIN SUITE AUDIT FAILED.');
process.exit(passedAll ? 0 : 1);
