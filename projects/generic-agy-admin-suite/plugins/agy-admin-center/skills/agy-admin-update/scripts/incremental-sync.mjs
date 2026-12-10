#!/usr/bin/env node
/**
 * AGY Admin Center Incremental SHA-256 Updater (Hardened, Path-Confined, Tag-Pinned, Zero Git, Zero Temp)
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-AGY-ADMIN
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const ALLOWED_HOST = 'raw.githubusercontent.com';
const ALLOWED_REPO = 'peterfishergcp/gps-ai-hub';
const SUITE_DIR = 'generic-agy-admin-suite';
const ALLOWED_PLUGIN = 'agy-admin-center';
const ALLOWED_ROOT_FILES = ['README.md', 'plugin.json'];
const DEFAULT_REF = 'agy-admin-v1.6.1';
const REF_ENV_VAR = 'AGY_ADMIN_REF';
const SAFE_REF_RE = /^[a-zA-Z0-9._/-]{1,80}$/;
const SAFE_SEG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15000;
const MAX_BYTES = 10 * 1024 * 1024;

function buildTlsAgent() {
  const caCandidates = [
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    process.env.CURL_CA_BUNDLE,
    path.join(os.homedir(), '.gemini', 'config', '.corp-ca.pem'),
    '/etc/ssl/cert.pem',
    '/etc/ssl/certs/ca-certificates.crt',
    '/etc/pki/tls/certs/ca-bundle.crt'
  ].filter(Boolean);
  const extraPems = [];
  for (const fp of caCandidates) {
    try {
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        const pem = fs.readFileSync(fp, 'utf-8');
        if (pem.includes('-----BEGIN CERTIFICATE-----')) extraPems.push(pem);
      }
    } catch {}
  }
  if (!extraPems.length) return new https.Agent({ rejectUnauthorized: true, minVersion: 'TLSv1.2' });
  return new https.Agent({
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
    ca: [...tls.rootCertificates, ...extraPems]
  });
}

const HTTPS_AGENT = buildTlsAgent();

function parseArgs(argv) {
  let dryRun = false;
  let skillFilter = null;
  let ref = process.env[REF_ENV_VAR] || DEFAULT_REF;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dry-run' || argv[i] === '--check') dryRun = true;
    else if (argv[i] === '--skill' && argv[i + 1]) skillFilter = argv[++i].trim().replace(/^\//, '');
    else if (argv[i] === '--ref' && argv[i + 1]) ref = argv[++i].trim();
  }
  if (!SAFE_REF_RE.test(ref) || ref.includes('..') || ref.startsWith('/')) {
    throw new Error(`Invalid release tag/ref: ${ref}`);
  }
  return { dryRun, skillFilter, ref };
}

function isSafeRelPath(relPath) {
  if (!relPath || typeof relPath !== 'string' || relPath.startsWith('/') || relPath.includes('\\')) return false;
  const parts = relPath.split('/');
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..' && SAFE_SEG_RE.test(p));
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function httpsGetBuffer(urlStr, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { return reject(new Error(`Invalid URL: ${urlStr}`)); }
    if (u.protocol !== 'https:' || u.hostname !== ALLOWED_HOST) {
      return reject(new Error(`Refusing disallowed URL host or protocol: ${urlStr}`));
    }
    const req = https.get(u, { agent: HTTPS_AGENT, timeout: TIMEOUT_MS, headers: { 'User-Agent': `${ALLOWED_PLUGIN}-updater/1.6.1` } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if (redirectsLeft <= 0) return reject(new Error(`Exceeded redirect limit fetching ${urlStr}`));
        const nextUrl = new URL(res.headers.location, u).toString();
        return resolve(httpsGetBuffer(nextUrl, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} fetching ${urlStr}`));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > MAX_BYTES) {
          req.destroy(new Error(`Download exceeded ${MAX_BYTES} byte cap`));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error(`Timed out after ${TIMEOUT_MS}ms fetching ${urlStr}`)));
    req.on('error', reject);
  });
}

function assertConfinedTarget(allowedRoot, targetPath) {
  const resolvedRoot = path.resolve(allowedRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Refusing write outside ${ALLOWED_PLUGIN}: ${targetPath}`);
  }
  if (fs.existsSync(resolvedTarget) && fs.lstatSync(resolvedTarget).isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symlink: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

async function syncFile(rawBase, allowedRoot, relUrlPath, destPath, expectedSha, dryRun) {
  if (!isSafeRelPath(relUrlPath)) {
    throw new Error(`Unsafe relative path in manifest: ${relUrlPath}`);
  }
  if (!/^[a-f0-9]{64}$/i.test(String(expectedSha || ''))) {
    throw new Error(`Invalid SHA-256 digest in manifest for ${relUrlPath}`);
  }
  const safeDest = assertConfinedTarget(allowedRoot, destPath);
  const exists = fs.existsSync(safeDest);
  if (exists && sha256(fs.readFileSync(safeDest)) === expectedSha.toLowerCase()) {
    return 'unchanged';
  }
  if (dryRun) return exists ? 'would-update' : 'would-add';
  const buf = await httpsGetBuffer(`${rawBase}/${relUrlPath}`);
  if (sha256(buf) !== expectedSha.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${relUrlPath}`);
  }
  fs.mkdirSync(path.dirname(safeDest), { recursive: true });
  fs.writeFileSync(safeDest, buf);
  return exists ? 'updated' : 'added';
}

export async function syncPluginRootFiles({ rawBase, allowedRoot, rootManifest, dryRun, syncFn = syncFile }) {
  const entries = rootManifest && typeof rootManifest === 'object' ? rootManifest : {};
  for (const key of Object.keys(entries)) {
    if (!ALLOWED_ROOT_FILES.includes(key)) {
      throw new Error(`Refusing non-allow-listed plugin root file in manifest: ${key}`);
    }
  }
  const results = [];
  // Sync in fixed order so plugin.json is always written LAST after README.md
  for (const relFile of ALLOWED_ROOT_FILES) {
    if (!(relFile in entries)) continue;
    const expectedSha = entries[relFile];
    const urlPath = `plugins/${ALLOWED_PLUGIN}/${relFile}`;
    const dest = path.join(allowedRoot, relFile);
    const status = await syncFn(rawBase, allowedRoot, urlPath, dest, expectedSha, dryRun);
    results.push({ relFile, status });
  }
  return results;
}

export async function runUpdater({ argv = process.argv, syncFn = syncFile, fetchManifestFn = httpsGetBuffer } = {}) {
  const { dryRun, skillFilter, ref } = parseArgs(argv);
  const rawBase = `https://${ALLOWED_HOST}/${ALLOWED_REPO}/${ref}/projects/${SUITE_DIR}`;
  const allowedRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins', ALLOWED_PLUGIN);

  const manifestBuf = await fetchManifestFn(`${rawBase}/version-manifest.json`);
  const manifest = JSON.parse(manifestBuf.toString('utf-8').replace(/^\uFEFF/, ''));
  const summary = { suiteVersion: manifest.suiteVersion, ref, added: [], updated: [], unchanged: 0 };

  // Pre-validate root manifest allow-list cleanly even before partial writes
  if (manifest.pluginRootManifest && typeof manifest.pluginRootManifest === 'object') {
    for (const key of Object.keys(manifest.pluginRootManifest)) {
      if (!ALLOWED_ROOT_FILES.includes(key)) {
        throw new Error(`Refusing non-allow-listed plugin root file in manifest: ${key}`);
      }
    }
  }

  const skillManifest = manifest.skillManifest || {};
  const skills = Object.keys(skillManifest).filter((k) => !skillFilter || k === skillFilter);
  for (const sKey of skills) {
    const entry = skillManifest[sKey];
    if (!entry || entry.plugin !== ALLOWED_PLUGIN || !SAFE_SEG_RE.test(String(entry.skill || ''))) {
      throw new Error(`Refusing manifest skill entry outside ${ALLOWED_PLUGIN}: ${sKey}`);
    }
    for (const [relFile, expectedSha] of Object.entries(entry.files || {})) {
      if (!isSafeRelPath(relFile)) throw new Error(`Unsafe skill file path: ${relFile}`);
      const urlPath = `plugins/${ALLOWED_PLUGIN}/skills/${entry.skill}/${relFile}`;
      const dest = path.join(allowedRoot, 'skills', entry.skill, relFile);
      const status = await syncFn(rawBase, allowedRoot, urlPath, dest, expectedSha, dryRun);
      if (status === 'unchanged') summary.unchanged += 1;
      else if (status.includes('add')) summary.added.push(`${entry.skill}/${relFile}`);
      else summary.updated.push(`${entry.skill}/${relFile}`);
    }
  }

  if (!skillFilter) {
    for (const [scKey, entry] of Object.entries(manifest.sidecarManifest || {})) {
      const scName = String((entry && (entry.sidecar || scKey)) || '');
      if (!entry || entry.plugin !== ALLOWED_PLUGIN || !SAFE_SEG_RE.test(scName)) {
        throw new Error(`Refusing manifest sidecar entry outside ${ALLOWED_PLUGIN}: ${scKey}`);
      }
      for (const [relFile, expectedSha] of Object.entries(entry.files || {})) {
        if (!isSafeRelPath(relFile)) throw new Error(`Unsafe sidecar file path: ${relFile}`);
        const urlPath = `plugins/${ALLOWED_PLUGIN}/sidecars/${scName}/${relFile}`;
        const dest = path.join(allowedRoot, 'sidecars', scName, relFile);
        const status = await syncFn(rawBase, allowedRoot, urlPath, dest, expectedSha, dryRun);
        if (status === 'unchanged') summary.unchanged += 1;
        else if (status.includes('add')) summary.added.push(`sidecar/${relFile}`);
        else summary.updated.push(`sidecar/${relFile}`);
      }
    }

    const rootResults = await syncPluginRootFiles({
      rawBase,
      allowedRoot,
      rootManifest: manifest.pluginRootManifest,
      dryRun,
      syncFn,
    });
    for (const { relFile, status } of rootResults) {
      if (status === 'unchanged') summary.unchanged += 1;
      else if (status.includes('add')) summary.added.push(relFile);
      else summary.updated.push(relFile);
    }
  }

  console.log(`=== AGY Admin Center ${dryRun ? 'Dry-Run' : 'Sync'} (v${summary.suiteVersion} | ref: ${ref} | PF-AGY-ADMIN) ===`);
  console.log(`Added: ${summary.added.length} | Updated: ${summary.updated.length} | Unchanged: ${summary.unchanged}`);
  if (summary.added.length) console.log('  + ' + summary.added.join(', '));
  if (summary.updated.length) console.log('  ~ ' + summary.updated.join(', '));
  return summary;
}

const isCliEntry = (() => {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isCliEntry) {
  runUpdater().catch((err) => {
    const msg = String((err && err.message) || err);
    console.error(msg);
    if (/UNABLE_TO_GET_ISSUER_CERT|SELF_SIGNED_CERT|CERT_HAS_EXPIRED|local issuer certificate/i.test(msg)) {
      console.error('TLS proxy CA hint (never disable TLS verification): export your OS/proxy root CA PEM to ~/.gemini/config/.corp-ca.pem (macOS: security find-certificate -a -p /Library/Keychains/System.keychain > ~/.gemini/config/.corp-ca.pem) or set NODE_EXTRA_CA_CERTS, then re-run.');
    }
    process.exit(1);
  });
}
