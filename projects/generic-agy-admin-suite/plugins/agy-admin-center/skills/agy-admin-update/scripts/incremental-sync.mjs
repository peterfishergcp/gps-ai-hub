#!/usr/bin/env node
/**
 * AGY Admin Center Incremental SHA-256 Updater (Zero Git, Zero /tmp)
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-AGY-ADMIN
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const RAW_BASE = process.env.AGY_ADMIN_RAW_BASE || 'https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite';
const PLUGINS_ROOT = path.join(os.homedir(), '.gemini', 'config', 'plugins');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skillIdx = args.indexOf('--skill');
const skillFilter = skillIdx >= 0 ? args[skillIdx + 1] : null;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function httpsGetBuffer(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(httpsGetBuffer(res.headers.location));
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

async function syncFile(relUrlPath, destPath, expectedSha) {
  const exists = fs.existsSync(destPath);
  if (exists && sha256(fs.readFileSync(destPath)) === expectedSha) {
    return 'unchanged';
  }
  if (dryRun) return exists ? 'would-update' : 'would-add';
  const buf = await httpsGetBuffer(`${RAW_BASE}/${relUrlPath}`);
  if (sha256(buf) !== expectedSha) {
    throw new Error(`SHA-256 mismatch for ${relUrlPath}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return exists ? 'updated' : 'added';
}

async function main() {
  const manifestBuf = await httpsGetBuffer(`${RAW_BASE}/version-manifest.json`);
  const manifest = JSON.parse(manifestBuf.toString('utf-8').replace(/^\uFEFF/, ''));
  const summary = { suiteVersion: manifest.suiteVersion, added: [], updated: [], unchanged: 0 };

  const skillManifest = manifest.skillManifest || {};
  const skills = Object.keys(skillManifest).filter((k) => !skillFilter || k === skillFilter);
  for (const sKey of skills) {
    const entry = skillManifest[sKey];
    for (const [relFile, expectedSha] of Object.entries(entry.files || {})) {
      const urlPath = `plugins/${entry.plugin}/skills/${entry.skill}/${relFile}`;
      const dest = path.join(PLUGINS_ROOT, entry.plugin, 'skills', entry.skill, relFile);
      const status = await syncFile(urlPath, dest, expectedSha);
      if (status === 'unchanged') summary.unchanged += 1;
      else if (status.includes('add')) summary.added.push(`${entry.skill}/${relFile}`);
      else summary.updated.push(`${entry.skill}/${relFile}`);
    }
  }

  if (!skillFilter) {
    for (const [scKey, entry] of Object.entries(manifest.sidecarManifest || {})) {
      for (const [relFile, expectedSha] of Object.entries(entry.files || {})) {
        const urlPath = `plugins/${entry.plugin}/sidecars/${entry.sidecar || scKey}/${relFile}`;
        const dest = path.join(PLUGINS_ROOT, entry.plugin, 'sidecars', entry.sidecar || scKey, relFile);
        const status = await syncFile(urlPath, dest, expectedSha);
        if (status === 'unchanged') summary.unchanged += 1;
        else if (status.includes('add')) summary.added.push(`sidecar/${relFile}`);
        else summary.updated.push(`sidecar/${relFile}`);
      }
    }
  }

  console.log(`=== AGY Admin Center ${dryRun ? 'Dry-Run' : 'Sync'} (v${summary.suiteVersion} | PF-AGY-ADMIN) ===`);
  console.log(`Added: ${summary.added.length} | Updated: ${summary.updated.length} | Unchanged: ${summary.unchanged}`);
  if (summary.added.length) console.log('  + ' + summary.added.join(', '));
  if (summary.updated.length) console.log('  ~ ' + summary.updated.join(', '));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
