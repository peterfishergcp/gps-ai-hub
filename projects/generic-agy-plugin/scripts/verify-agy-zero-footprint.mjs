#!/usr/bin/env node
/**
 * Generic AGY Plugin Suite — 10-Gate Zero-Footprint & Clean-Uninstall Verifier
 * (`scripts/verify-agy-zero-footprint.mjs`)
 *
 * Deterministically verifies all locked-down corporate laptop & Zero-Footprint invariants:
 *   Gate 1  — Subprocess Hygiene (0 hooks.json; only built-in `agy-node` `agy-ge-bridge` MCP allowed — 0 npx/uvx/python/docker)
 *   Gate 2  — Zero external npm/Python runtime dependencies (`package.json`, `node_modules`, `.venv`)
 *   Gate 3  — Zero sidecar TCP port listeners (`http.createServer`, `net.createServer`, `.listen(`)
 *   Gate 4  — Zero `/tmp`, `%TEMP%`, `os.tmpdir()`, `~/my-antigravity`, or `~/.gemini/agy-profile.md` leaks across code, skills & cron manifests
 *   Gate 5  — Opt-in background automations (`agy-twin-automations` ships `"disabled": true`; 8 core plugins active)
 *   Gate 6  — Windows PowerShell 5.1 UTF-8 BOM-free JSON & zero external CDN `<script>` tags in sidecars
 *   Gate 7  — `dist/generic-agy-plugin.zip` safety (<750 KB, zero symlinks, installer parity)
 *   Gate 8  — Live hermetic install in jailed `$HOME` + canary `TMPDIR` (0 `/tmp` writes, 0 files outside `.gemini/config`)
 *   Gate 9  — Live runtime execution (`vault_core`, `antigravity_updates`, `token_meter`, `coord_core`, `ge_instance_mcp`) with `PATH=""`
 *   Gate 10 — Live 1-command clean uninstall (`--purge-data`) preserving user Personal Skills with 0 AGY residue
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUITE_ROOT = path.resolve(__dirname, '..');
const PLUGINS_DIR = path.join(SUITE_ROOT, 'plugins');

const EXPECTED_PLUGINS = [
  'agy-design-studio',
  'agy-engineering-cloud',
  'agy-onboarding',
  'agy-public-workflows',
  'agy-second-brain',
  'agy-security',
  'agy-twin-automations',
];

const results = [];

function recordGate(num, title, passed, detail) {
  results.push({ num, title, passed, detail });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] Gate ${String(num).padStart(2, '0')} · ${title} — ${detail}`);
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name.startsWith('.zf_test_sandbox_')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) {
      out.push({ path: full, isSymlink: true, isDir: false });
      continue;
    }
    if (ent.isDirectory()) {
      out.push({ path: full, isSymlink: false, isDir: true });
      walkFiles(full, out);
    } else {
      out.push({ path: full, isSymlink: false, isDir: false });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gate 1: Zero `mcp_config.json` or `hooks.json` subprocess definitions
// ---------------------------------------------------------------------------
function checkGate1(allPluginEntries) {
  const forbidden = allPluginEntries.filter(
    (e) => !e.isDir && (path.basename(e.path) === 'mcp_config.json' || path.basename(e.path) === 'hooks.json')
  );
  recordGate(
    1,
    'Zero Local MCP / Hook Subprocesses',
    forbidden.length === 0,
    forbidden.length
      ? `Found: ${forbidden.map((f) => path.relative(SUITE_ROOT, f.path)).join(', ')}`
      : '0 mcp_config.json and 0 hooks.json across all 7 AGY plugins'
  );
}

// ---------------------------------------------------------------------------
// Gate 2: Zero external npm / Python runtime dependencies
// ---------------------------------------------------------------------------
function checkGate2(allPluginEntries) {
  const issues = [];
  let pkgCount = 0;
  for (const e of allPluginEntries) {
    const base = path.basename(e.path);
    const rel = path.relative(SUITE_ROOT, e.path);
    if (e.isDir && (base === 'node_modules' || base === '.venv' || base === '__pycache__')) {
      issues.push(`Forbidden directory: ${rel}`);
    }
    if (!e.isDir && (base === 'requirements.txt' || base === 'pyproject.toml' || base === 'package-lock.json')) {
      issues.push(`External dependency manifest: ${rel}`);
    }
    if (!e.isDir && base === 'package.json') {
      pkgCount++;
      const pkg = JSON.parse(fs.readFileSync(e.path, 'utf-8').replace(/^\uFEFF/, ''));
      for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        if (pkg[k] && Object.keys(pkg[k]).length > 0) {
          issues.push(`${rel} declares non-empty ${k}: ${Object.keys(pkg[k]).join(', ')}`);
        }
      }
    }
  }
  recordGate(
    2,
    'Zero External Runtime Dependencies',
    issues.length === 0,
    issues.length ? issues.join('; ') : `Verified ${pkgCount} sidecar package.json files (0 npm/pip dependencies, 0 node_modules)`
  );
}

// ---------------------------------------------------------------------------
// Gate 3: Zero TCP / HTTP port listeners inside all sidecars
// ---------------------------------------------------------------------------
function checkGate3(allPluginEntries) {
  const sidecarCode = allPluginEntries.filter(
    (e) => !e.isDir && e.path.includes(`${path.sep}sidecars${path.sep}`) && /\.(mjs|js|cjs)$/.test(e.path)
  );
  const issues = [];
  const listenRe = /\b(http\.createServer|https\.createServer|net\.createServer|\.listen\s*\()/;
  for (const f of sidecarCode) {
    const txt = fs.readFileSync(f.path, 'utf-8');
    const m = txt.match(listenRe);
    if (m) issues.push(`${path.relative(SUITE_ROOT, f.path)} calls ${m[1]}`);
  }
  recordGate(
    3,
    'Zero Sidecar Firewall / TCP Port Listeners',
    issues.length === 0,
    issues.length ? issues.join('; ') : `Scanned ${sidecarCode.length} sidecar JS/MJS files (100% SidecarApp IPC, 0 TCP listeners)`
  );
}

// ---------------------------------------------------------------------------
// Gate 4: Zero `/tmp`, `%TEMP%`, `os.tmpdir()`, `~/my-antigravity`, or `~/.gemini/agy-profile.md` leaks
// ---------------------------------------------------------------------------
function checkGate4(allSuiteEntries) {
  const issues = [];
  const codeEntries = allSuiteEntries.filter(
    (e) =>
      !e.isDir &&
      !e.path.endsWith('verify-agy-zero-footprint.mjs') &&
      /\.(mjs|js|sh|ps1)$/.test(e.path)
  );

  for (const f of codeEntries) {
    const rel = path.relative(SUITE_ROOT, f.path);
    const strippedBlocks = fs
      .readFileSync(f.path, 'utf-8')
      .replace(/<#[\s\S]*?#>/g, (m) => '\n'.repeat((m.match(/\n/g) || []).length))
      .replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat((m.match(/\n/g) || []).length));
    const lines = strippedBlocks.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) return;
      if (/\bos\.tmpdir\s*\(/.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} calls os.tmpdir()`);
      }
      if (/(['"`])\/(?:private\/|var\/)?tmp\//.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} references /tmp path`);
      }
      if (/\$env:TEMP\b|%TEMP%/i.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} references Windows %TEMP%`);
      }
      if (/~\/my-antigravity\b|\$\{HOME\}\/my-antigravity\b/.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} references ~/my-antigravity outside ~/.gemini/config`);
      }
      if (/~\/\.gemini\/agy-profile\.md/.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} writes ~/.gemini/agy-profile.md outside ~/.gemini/config`);
      }
    });
  }

  // Also check all SKILL.md, AGENTS.md, README.md, and cron sidecar.json files so agent prompts never write outside ~/.gemini/config!
  const docAndManifestEntries = allSuiteEntries.filter(
    (e) =>
      !e.isDir &&
      !e.path.endsWith('verify-agy-zero-footprint.mjs') &&
      /\.(md|json)$/.test(e.path)
  );
  for (const f of docAndManifestEntries) {
    const rel = path.relative(SUITE_ROOT, f.path);
    const txt = fs.readFileSync(f.path, 'utf-8');
    if (/~\/my-antigravity\b|\$\{HOME\}\/my-antigravity\b/.test(txt)) {
      issues.push(`${rel} instructs agent/cron to use ~/my-antigravity outside ~/.gemini/config`);
    }
    if (/~\/\.gemini\/agy-profile\.md/.test(txt)) {
      issues.push(`${rel} instructs agent to write ~/.gemini/agy-profile.md outside ~/.gemini/config`);
    }
  }

  recordGate(
    4,
    'Zero /tmp, %TEMP%, or Outside-Config Path Leaks',
    issues.length === 0,
    issues.length
      ? issues.slice(0, 5).join('; ')
      : `Scanned ${codeEntries.length} code files + ${docAndManifestEntries.length} skill/cron/doc files (0 outside-config paths)`
  );
}

// ---------------------------------------------------------------------------
// Gate 5: Plugin Manifest Inventory & Opt-In Background Crons (`agy-twin-automations` disabled)
// ---------------------------------------------------------------------------
function checkGate5() {
  const issues = [];
  const actual = fs
    .readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();

  if (JSON.stringify(actual) !== JSON.stringify(EXPECTED_PLUGINS)) {
    issues.push(`Plugin list mismatch: got [${actual.join(', ')}]`);
  }

  for (const p of actual) {
    const pjPath = path.join(PLUGINS_DIR, p, 'plugin.json');
    if (!fs.existsSync(pjPath)) {
      issues.push(`Missing ${p}/plugin.json`);
      continue;
    }
    const pj = JSON.parse(fs.readFileSync(pjPath, 'utf-8'));
    if (p === 'agy-twin-automations' && pj.disabled !== true) {
      issues.push('agy-twin-automations/plugin.json must have "disabled": true by default');
    }
    if (p !== 'agy-twin-automations' && pj.disabled === true) {
      issues.push(`${p}/plugin.json unexpectedly disabled`);
    }
  }
  recordGate(
    5,
    'Plugin Inventory & Opt-In Cron Guardrail',
    issues.length === 0,
    issues.length ? issues.join('; ') : '6 interactive/skill plugins enabled; agy-twin-automations opt-in disabled by default'
  );
}

// ---------------------------------------------------------------------------
// Gate 6: UTF-8 BOM-Free JSON & Zero External CDN `<script>` Tags in Sidecar HTML
// ---------------------------------------------------------------------------
function checkGate6(allSuiteEntries) {
  const issues = [];
  let jsonCount = 0;
  let htmlCount = 0;

  for (const e of allSuiteEntries) {
    if (e.isDir) continue;
    const rel = path.relative(SUITE_ROOT, e.path);
    if (e.path.endsWith('.json')) {
      jsonCount++;
      const buf = fs.readFileSync(e.path);
      if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
        issues.push(`UTF-8 BOM found in ${rel}`);
      }
      try {
        JSON.parse(buf.toString('utf-8'));
      } catch (err) {
        issues.push(`Invalid JSON in ${rel}: ${err.message}`);
      }
    }
    if (e.path.includes(`${path.sep}sidecars${path.sep}`) && e.path.endsWith('.html')) {
      htmlCount++;
      const html = fs.readFileSync(e.path, 'utf-8');
      if (/<script[^>]+src=["']https?:\/\//i.test(html) || /<link[^>]+href=["']https?:\/\//i.test(html)) {
        issues.push(`External CDN dependency in sidecar HTML: ${rel}`);
      }
    }
  }
  recordGate(
    6,
    'BOM-Free JSON & Offline Sidecar HTML',
    issues.length === 0,
    issues.length ? issues.join('; ') : `Verified ${jsonCount} BOM-free JSON files and ${htmlCount} offline-ready sidecar HTML files`
  );
}

// ---------------------------------------------------------------------------
// Gate 7: `dist/generic-agy-plugin.zip` Safety, Symlink Hygiene & Installer Parity
// ---------------------------------------------------------------------------
function checkGate7(allSuiteEntries) {
  const issues = [];
  const symlinks = allSuiteEntries.filter((e) => e.isSymlink);
  if (symlinks.length > 0) {
    issues.push(`Symlinks found: ${symlinks.map((s) => path.relative(SUITE_ROOT, s.path)).join(', ')}`);
  }

  for (const ext of ['sh', 'ps1']) {
    const top = fs.readFileSync(path.join(SUITE_ROOT, 'scripts', `install-agy-suite.${ext}`), 'utf-8');
    const embedded = fs.readFileSync(
      path.join(PLUGINS_DIR, 'agy-onboarding', 'skills', 'agy-update', 'scripts', `install-agy-suite.${ext}`),
      'utf-8'
    );
    if (top !== embedded) {
      issues.push(`install-agy-suite.${ext} differs between scripts/ and agy-update/scripts/`);
    }
  }

  const distZip = path.join(SUITE_ROOT, 'dist', 'generic-agy-plugin.zip');
  const distSha = path.join(SUITE_ROOT, 'dist', 'generic-agy-plugin.zip.sha256');
  const wsZip = path.join(SUITE_ROOT, 'workshop', 'dist', 'generic-agy-plugin.zip');
  const wsSha = path.join(SUITE_ROOT, 'workshop', 'dist', 'generic-agy-plugin.zip.sha256');
  let sizeKb = 0;
  if (!fs.existsSync(distZip)) {
    issues.push('Missing dist/generic-agy-plugin.zip');
  } else {
    const b1 = fs.readFileSync(distZip);
    sizeKb = Math.round((b1.length / 1024) * 10) / 10;
    if (sizeKb > 750) issues.push(`Bundle exceeds 750 KB cap (${sizeKb} KB)`);
    const actualSha = crypto.createHash('sha256').update(b1).digest('hex');
    if (!fs.existsSync(distSha)) {
      issues.push('Missing dist/generic-agy-plugin.zip.sha256');
    } else {
      const shaText = fs.readFileSync(distSha, 'utf-8').trim();
      const shaToken = shaText.split(/\s+/)[0].toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(shaToken) || shaToken !== actualSha) {
        issues.push('dist/generic-agy-plugin.zip.sha256 digest mismatch');
      }
      if (fs.existsSync(wsSha) && fs.readFileSync(wsSha, 'utf-8') !== fs.readFileSync(distSha, 'utf-8')) {
        issues.push('workshop/dist/generic-agy-plugin.zip.sha256 out of sync with dist/');
      }
    }
    if (fs.existsSync(wsZip)) {
      const b2 = fs.readFileSync(wsZip);
      if (!b1.equals(b2)) issues.push('workshop/dist/generic-agy-plugin.zip out of sync with dist/');
    }
  }

  recordGate(
    7,
    'Archive Hygiene, SHA-256 Digest & Installer Parity',
    issues.length === 0,
    issues.length ? issues.join('; ') : `dist/generic-agy-plugin.zip (${sizeKb} KB), SHA-256 verified, 0 symlinks, sh/ps1 installers in sync`
  );
}

// ---------------------------------------------------------------------------
// Gates 8, 9 & 10: Live Hermetic Install, Stripped-PATH Runtime & Zero-Residue Uninstall
// ---------------------------------------------------------------------------
async function checkHermeticLifecycleGates() {
  const sandbox = path.join(SUITE_ROOT, `.zf_test_sandbox_${process.pid}`);
  const fakeHome = path.join(sandbox, 'home');
  const canaryTmp = path.join(sandbox, 'canary_tmp');
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(fakeHome, { recursive: true, mode: 0o700 });
  fs.mkdirSync(canaryTmp, { recursive: true, mode: 0o700 });

  try {
    const baseEnv = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      TMPDIR: canaryTmp,
      TEMP: canaryTmp,
      TMP: canaryTmp,
    };

    // Seed deprecated v1.9.x plugins + plugin_data credential directories to prove upgrade auto-cleanup purges both while preserving user memory
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-connectors'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-coordinator'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-connectors', 'plugin.json'), '{"name":"agy-connectors"}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-coordinator', 'plugin.json'), '{"name":"agy-coordinator"}\n');
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-connectors'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-coordinator'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'my-antigravity', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-connectors', 'connectors.json'), '{"stale":true}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-coordinator', 'voice_prefs.json'), '{"staleSecret":true}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'my-antigravity', 'memory', 'action_items.md'), '# Preserved\n');

    // --- Gate 8: Live Hermetic Install ---
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(SUITE_ROOT, 'scripts', 'install-agy-suite.ps1'),
          '-TargetConfigDir',
          path.join(fakeHome, '.gemini', 'config'),
        ],
        { env: baseEnv, stdio: 'pipe' }
      );
    } else {
      execFileSync(
        'bash',
        [
          path.join(SUITE_ROOT, 'scripts', 'install-agy-suite.sh'),
          '--target-config-dir',
          path.join(fakeHome, '.gemini', 'config'),
        ],
        { env: baseEnv, stdio: 'pipe' }
      );
    }

    const tmpAfterInstall = fs.readdirSync(canaryTmp);
    const homeEntries = fs
      .readdirSync(fakeHome)
      .filter((n) => !(process.platform === 'win32' && n === 'AppData'));
    const geminiEntries = fs.existsSync(path.join(fakeHome, '.gemini'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini'))
      : [];
    const configEntries = fs.existsSync(path.join(fakeHome, '.gemini', 'config'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'config'))
      : [];
    const stageLeftovers = configEntries.filter((n) => n.startsWith('.install_stage'));
    const installedPlugins = fs
      .readdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins'))
      .sort();

    const g8Issues = [];
    if (tmpAfterInstall.length > 0) g8Issues.push(`Canary TMPDIR touched: ${tmpAfterInstall.join(', ')}`);
    if (JSON.stringify(homeEntries) !== JSON.stringify(['.gemini'])) {
      g8Issues.push(`Unexpected $HOME entries: ${homeEntries.join(', ')}`);
    }
    if (JSON.stringify(geminiEntries) !== JSON.stringify(['config'])) {
      g8Issues.push(`Unexpected ~/.gemini entries outside config/: ${geminiEntries.join(', ')}`);
    }
    if (stageLeftovers.length > 0) g8Issues.push(`Staging dir not cleaned: ${stageLeftovers.join(', ')}`);
    if (JSON.stringify(installedPlugins) !== JSON.stringify(EXPECTED_PLUGINS)) {
      g8Issues.push(`Installed plugins mismatch: ${installedPlugins.join(', ')}`);
    }
    if (
      fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-connectors')) ||
      fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'agy-coordinator'))
    ) {
      g8Issues.push('Legacy plugin_data/agy-{connectors,coordinator} was not purged during install');
    }
    if (!fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'my-antigravity', 'memory', 'action_items.md'))) {
      g8Issues.push('User memory in plugin_data/my-antigravity/memory/ was not preserved during install');
    }

    recordGate(
      8,
      'Hermetic Sandbox Install (Jailed $HOME & Canary /tmp)',
      g8Issues.length === 0,
      g8Issues.length
        ? g8Issues.join('; ')
        : 'Installed all 7 AGY plugins strictly inside ~/.gemini/config/ & auto-removed legacy agy-connectors/agy-coordinator (0 /tmp files, 0 home clutter)'
    );

    // --- Gate 9: Live Runtime Exercise With Stripped PATH (Zero gcloud / python / git / npm) ---
    const runtimeScript = `
      import fs from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const cfg = path.join(process.env.HOME, '.gemini', 'config');
      const plugins = path.join(cfg, 'plugins');

      const vaultCore = await import(pathToFileURL(path.join(plugins, 'agy-second-brain', 'scripts', 'vault_core.mjs')).href);
      const updatesMod = await import(pathToFileURL(path.join(plugins, 'agy-second-brain', 'sidecars', 'twin-vault-ui', 'antigravity_updates.mjs')).href);
      const tokenMeter = await import(pathToFileURL(path.join(plugins, 'agy-onboarding', 'sidecars', 'agy-skill-manager', 'token_meter.mjs')).href);
      const catalogMod = await import(pathToFileURL(path.join(plugins, 'agy-onboarding', 'sidecars', 'agy-skill-manager', 'seed_prompts_catalog.mjs')).href);

      // Verify one-time non-destructive auto-migration from legacy ~/.gemini/config/plugin_data/my-antigravity/memory
      const migratedRoot = vaultCore.getVaultRoot();
      const expectedSuffix = path.join('.gemini', 'antigravity', 'plugin_data', 'my-antigravity', 'memory');
      const migratedActionItems = path.join(migratedRoot, 'action_items.md');
      if (!migratedRoot.endsWith(expectedSuffix) || !fs.existsSync(migratedActionItems) || !fs.readFileSync(migratedActionItems, 'utf-8').includes('# Preserved')) {
        throw new Error('Legacy plugin_data memory auto-migration failed: ' + migratedRoot);
      }

      vaultCore.initializeVault({ role: 'public-sector', name: 'AGY Test User', roleTitle: 'Operations Analyst', org: 'Agency Ops', seedDemo: true, force: true });
      const vs = vaultCore.getVaultState();
      const up = updatesMod.getUpdatesState();
      updatesMod.saveUpdatesPreferences({ completeStep: 'connect-workspace' });
      tokenMeter.writeTokenPrefs({ planTier: 'plus', rateProfile: 'orchestrator' });
      const tp = tokenMeter.readTokenPrefs();

      const cat = catalogMod.buildSkillsCatalog(plugins, { personalSkillsRoot: path.join(cfg, 'skills') });
      const designCat = cat.find((c) => c.categoryId === 'agy-design-studio');
      const slidesSkill = designCat && Array.isArray(designCat.skills) ? designCat.skills.find((s) => s.id === 'slides') : null;
      const sheetsSkill = designCat && Array.isArray(designCat.skills) ? designCat.skills.find((s) => s.id === 'agy-sheets-pro') : null;
      if (!slidesSkill || !slidesSkill.enabled || !String(slidesSkill.highlightBadge || '').includes('NEW')) {
        throw new Error('slides missing enabled state or NEW highlightBadge in catalog');
      }
      if (!sheetsSkill || !sheetsSkill.enabled || String(sheetsSkill.highlightBadge || '').includes('NEW')) {
        throw new Error('agy-sheets-pro should no longer carry NEW highlightBadge after Monday Drop move to slides');
      }
      const clawyPng = path.join(plugins, 'agy-onboarding', 'sidecars', 'agy-skill-manager', 'assets', 'clawy_mascot.png');
      const hasLegacyCat = cat.some((c) => c.categoryId === 'agy-connectors' || c.categoryId === 'agy-coordinator');

      // Re-seed legacy v1.9.x plugins + plugin_data credential folders to prove runtime self-healing prunes both
      fs.mkdirSync(path.join(plugins, 'agy-connectors'), { recursive: true });
      fs.mkdirSync(path.join(plugins, 'agy-coordinator'), { recursive: true });
      fs.writeFileSync(path.join(plugins, 'agy-connectors', 'plugin.json'), '{"name":"agy-connectors"}\\n');
      fs.writeFileSync(path.join(plugins, 'agy-coordinator', 'plugin.json'), '{"name":"agy-coordinator"}\\n');
      fs.mkdirSync(path.join(cfg, 'plugin_data', 'agy-connectors'), { recursive: true });
      fs.mkdirSync(path.join(cfg, 'plugin_data', 'agy-coordinator'), { recursive: true });
      fs.writeFileSync(path.join(cfg, 'plugin_data', 'agy-coordinator', 'voice_prefs.json'), '{"staleSecret":true}\\n');
      const pruned = catalogMod.pruneRetiredAgyPlugins(plugins);
      const legacyStillExists =
        fs.existsSync(path.join(plugins, 'agy-connectors')) ||
        fs.existsSync(path.join(plugins, 'agy-coordinator')) ||
        fs.existsSync(path.join(cfg, 'plugin_data', 'agy-connectors')) ||
        fs.existsSync(path.join(cfg, 'plugin_data', 'agy-coordinator'));

      if (!vs || !Array.isArray(up.items) || up.items.length < 5 || tp.planTier !== 'plus' || !Array.isArray(cat) || hasLegacyCat || !fs.existsSync(clawyPng) || legacyStillExists || pruned.length < 2) {
        throw new Error('Runtime state validation failed');
      }

      // Node VM DOM smoke-test: execute My Hub client scripts (token_pill_ui + tokeneconomics_and_updates_ui + app)
      const vm = await import('node:vm');
      const uiRoot = path.join(plugins, 'agy-second-brain', 'sidecars', 'twin-vault-ui');
      const tokenSummary = {
        windows: { last5h: {}, last24h: {}, last7d: {}, last30d: { estSpend30dUsd: 1.5, turns: 2, cacheHitPct: '80%' } },
        spendingCap: { estSpend30dUsd: 1.5, capUsd: 50, capUsedPct: 3, status: 'green' }
      };
      class FakeNode {
        constructor(tag) {
          this.tagName = String(tag || 'div').toUpperCase();
          this.children = [];
          this.style = {};
          this.dataset = {};
          this.attrs = {};
          this.listeners = {};
          this.id = '';
          this.className = '';
          this.textContent = '';
          this.checked = false;
          this.value = '';
          this.hidden = false;
          const self = this;
          this.classList = {
            toggle(c, force) {
              const s = new Set(String(self.className || '').split(/\\s+/).filter(Boolean));
              const add = force !== undefined ? Boolean(force) : !s.has(c);
              if (add) s.add(c); else s.delete(c);
              self.className = Array.from(s).join(' ');
            },
            add(c) { this.toggle(c, true); },
            remove(c) { this.toggle(c, false); },
            contains(c) { return String(self.className || '').split(/\\s+/).includes(c); }
          };
        }
        setAttribute(k, v) { if (k === 'id') this.id = String(v); else this.attrs[k] = String(v); }
        getAttribute(k) { return k === 'id' ? this.id : this.attrs[k]; }
        appendChild(ch) { if (ch) this.children.push(ch); return ch; }
        replaceChildren(...chs) { this.children = chs.filter(Boolean); }
        addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
        getBoundingClientRect() { return { top: 0, left: 0, right: 200, bottom: 30, width: 200, height: 30 }; }
        contains() { return false; }
        closest() { return null; }
        querySelectorAll(sel) {
          if (sel && sel.startsWith('.')) return findByClass(this, sel.slice(1));
          if (sel && sel.startsWith('#')) { const hit = findById(this, sel.slice(1)); return hit ? [hit] : []; }
          return [];
        }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
      }
      function findById(node, id) {
        if (!node) return null;
        if (node.id === id) return node;
        for (const c of (node.children || [])) {
          const hit = findById(c, id);
          if (hit) return hit;
        }
        return null;
      }
      function findByClass(node, cls, out = []) {
        if (!node) return out;
        if (String(node.className || '').split(/\\s+/).includes(cls)) out.push(node);
        for (const c of (node.children || [])) findByClass(c, cls, out);
        return out;
      }
      function collectText(node) {
        if (!node) return '';
        return (node.textContent || '') + ' ' + (node.children || []).map(collectText).join(' ');
      }
      function findByAttr(node, attr, val, out = []) {
        if (!node) return out;
        if (node.attrs && node.attrs[attr] === val) out.push(node);
        for (const c of (node.children || [])) findByAttr(c, attr, val, out);
        return out;
      }
      const headEl = new FakeNode('head');
      const bodyEl = new FakeNode('body');
      const viewRoot = new FakeNode('main'); viewRoot.id = 'view-root';
      const headerTitle = new FakeNode('div'); headerTitle.id = 'header-title';
      const headerSub = new FakeNode('div'); headerSub.id = 'header-sub';
      const toastEl = new FakeNode('div'); toastEl.id = 'toast';
      const btnRefresh = new FakeNode('button'); btnRefresh.id = 'btn-refresh';
      const btnCustomize = new FakeNode('button'); btnCustomize.id = 'btn-customize';
      const btnSkills = new FakeNode('button'); btnSkills.id = 'btn-open-skills-ext';
      const topbarActions = new FakeNode('div'); topbarActions.className = 'topbar-actions';
      const ovTab = new FakeNode('button'); ovTab.className = 'tab-btn active'; ovTab.dataset.tab = 'overview';
      [viewRoot, headerTitle, headerSub, toastEl, btnRefresh, btnCustomize, btnSkills, topbarActions, ovTab].forEach((n) => bodyEl.appendChild(n));
      const storageMap = new Map();
      const fakeStorage = {
        getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
        setItem: (k, v) => storageMap.set(String(k), String(v)),
        removeItem: (k) => storageMap.delete(String(k)),
      };
      const fakeDoc = {
        head: headEl,
        body: bodyEl,
        activeElement: null,
        documentElement: new FakeNode('html'),
        createElement: (t) => new FakeNode(t),
        createElementNS: (_ns, t) => new FakeNode(t),
        createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
        getElementById: (id) => findById(bodyEl, id) || findById(headEl, id),
        querySelector: (sel) => (sel.startsWith('.') ? findByClass(bodyEl, sel.slice(1))[0] || null : null),
        querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(bodyEl, sel.slice(1)) : []),
        addEventListener: () => {}
      };
      const fakeWindow = {
        location: { search: '' },
        localStorage: fakeStorage,
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        innerWidth: 1024,
        innerHeight: 768,
        addEventListener: () => {},
        removeEventListener: () => {},
        document: fakeDoc,
        URLSearchParams,
        fetch: async (url, opts) => {
          const u = String(url || '');
          if (u.includes('/api/token-meter')) return { ok: true, json: async () => ({ summary: tokenSummary }) };
          if (u.includes('/api/clawy/live/status')) return { ok: true, text: async () => JSON.stringify({ ok: false, configured: false }), json: async () => ({ ok: false }) };
          if (u.includes('/api/updates/prefs')) {
            const payload = opts && opts.body ? JSON.parse(opts.body) : {};
            const sub = updatesMod.saveUpdatesPreferences(payload);
            return { ok: true, json: async () => ({ ok: true, subscription: sub, updates: updatesMod.getUpdatesState() }) };
          }
          if (u.includes('/api/state')) {
            return {
              ok: true,
              json: async () => ({
                vaultRoot: migratedRoot,
                clawyMascotDataUri: 'data:image/png;base64,AA==',
                profile: vs.profile || { role: 'Public Sector Analyst' },
                gtd: vs.gtd || { items: [] },
                initiatives: vs.initiatives || [],
                contacts: vs.contacts || { contacts: [] },
                tokenEconomics: tokenSummary,
                updates: updatesMod.getUpdatesState(),
                presets: vs.presets || []
              })
            };
          }
          return { ok: true, json: async () => ({ ok: true }) };
        }
      };
      fakeWindow.window = fakeWindow;
      fakeWindow.self = fakeWindow;
      const vmCtx = vm.createContext({
        window: fakeWindow, self: fakeWindow, document: fakeDoc, Node: FakeNode, HTMLElement: FakeNode,
        localStorage: fakeStorage, navigator: { clipboard: { writeText: async () => {} } },
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        URLSearchParams, Set, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean,
        encodeURIComponent, setTimeout, clearTimeout, console
      });
      for (const jsName of ['agy_showcase_ui.js', 'token_pill_ui.js', 'tokeneconomics_and_updates_ui.js', 'clawy_live_ui.js', 'app.js']) {
        vm.runInContext(fs.readFileSync(path.join(uiRoot, jsName), 'utf-8'), vmCtx, { filename: jsName });
      }
      await new Promise((r) => setTimeout(r, 40));
      const ovText = collectText(viewRoot);
      if (ovText.includes('Unable to load My Hub')) {
        throw new Error('My Hub VM render crashed: ' + ovText.slice(0, 220));
      }
      if (!findById(viewRoot, 'whats-new-banner') || !findById(viewRoot, 'agy-updates-section')) {
        throw new Error('My Hub Overview VM render missing whats-new-banner or agy-updates-section');
      }
      if (!findById(viewRoot, 'btn-ask-clawy') || !findById(viewRoot, 'btn-clawy-live') || !findById(viewRoot, 'btn-hero-ask') || findByClass(viewRoot, 'hub-ask-pill').length === 0) {
        throw new Error('My Hub Overview VM render missing frosted Clawy ask bar controls');
      }
      const dayPills = findByClass(findById(viewRoot, 'whats-new-banner'), 'agy-day-pill').map((n) => n.textContent);
      if (!dayPills.includes('MON') || !dayPills.includes('WED') || !dayPills.includes('FRI')) {
        throw new Error('My Hub M-W-F banner missing MON/WED/FRI pills: ' + dayPills.join(','));
      }
      // Verify local-date M-W-F auto-advance, week cohort filtering, manual day-pill override, & cross-day dismissal
      const tuMod = vmCtx.window.AGYTokenAndUpdatesUI;
      if (!tuMod || typeof tuMod.resolveAutoDrop !== 'function' || typeof tuMod.getWeekDrops !== 'function') {
        throw new Error('AGYTokenAndUpdatesUI missing resolveAutoDrop/getWeekDrops helpers');
      }
      const dateCases = [
        [new Date(2026, 11, 13, 12, 0, 0), 'MON', 'agy-2026-12-14-slides'], // pre-Monday -> Week 1 MON
        [new Date(2026, 11, 14, 0, 5, 0), 'MON', 'agy-2026-12-14-slides'], // Week 1 Monday
        [new Date(2026, 11, 15, 23, 55, 0), 'MON', 'agy-2026-12-14-slides'], // Week 1 Tuesday
        [new Date(2026, 11, 16, 0, 1, 0), 'WED', 'agy-2026-12-16-wed-learn'], // Week 1 Wednesday
        [new Date(2026, 11, 17, 18, 0, 0), 'WED', 'agy-2026-12-16-wed-learn'], // Week 1 Thursday
        [new Date(2026, 11, 18, 8, 0, 0), 'FRI', 'agy-2026-12-18-fri-budget-audit'], // Week 1 Friday
        [new Date(2026, 11, 19, 14, 0, 0), 'FRI', 'agy-2026-12-18-fri-budget-audit'], // Week 1 Saturday
        [new Date(2026, 11, 20, 23, 50, 0), 'FRI', 'agy-2026-12-18-fri-budget-audit'], // Week 1 Sunday
        [new Date(2026, 11, 21, 9, 0, 0), 'MON', 'agy-2026-12-21-doc-design'], // Week 2 Monday
        [new Date(2026, 11, 23, 9, 0, 0), 'WED', 'agy-2026-12-23-wed-btw'], // Week 2 Wednesday
        [new Date(2026, 11, 25, 9, 0, 0), 'FRI', 'agy-2026-12-25-fri-weekly-impact'], // Week 2 Friday
        [new Date(2026, 11, 28, 9, 0, 0), 'MON', 'agy-2026-12-28-daily-brief'], // Week 3 Monday
        [new Date(2026, 11, 30, 9, 0, 0), 'WED', 'agy-2026-12-30-wed-compact'], // Week 3 Wednesday
        [new Date(2027, 0, 1, 9, 0, 0), 'FRI', 'agy-2027-01-01-fri-orchestrator'], // Week 3 Friday (Jan 1, 2027)
        [new Date(2027, 0, 5, 9, 0, 0), 'FRI', 'agy-2027-01-01-fri-orchestrator'], // Post-Week 3 holds latest Week 3 FRI
      ];
      for (const [dt, expSlot, expId] of dateCases) {
        const picked = tuMod.resolveAutoDrop(null, dt);
        if (!picked || picked.daySlot !== expSlot || picked.id !== expId) {
          throw new Error('resolveAutoDrop(' + dt.toString() + ') expected ' + expSlot + '/' + expId + ', got ' + (picked && picked.daySlot) + '/' + (picked && picked.id));
        }
      }
      if (dayPills.length !== 3) {
        throw new Error('Expected exactly 3 day pills for active week, got ' + dayPills.length);
      }
      // Verify multi-week filtering returns only the 3 pills of the active week cohort for Week 1, 2, 3
      for (const [dt, expTitle] of [
        [new Date(2026, 11, 14, 9, 0, 0), 'Build 16:9 Executive Decks'],
        [new Date(2026, 11, 21, 9, 0, 0), 'Build Print-Ready 1-Page Memos'],
        [new Date(2026, 11, 23, 9, 0, 0), 'Ask Side Questions Without Losing Focus'],
        [new Date(2026, 11, 25, 9, 0, 0), 'Capture Your Year-End Impact Ledger'],
        [new Date(2026, 11, 28, 9, 0, 0), 'Start 2027 With a 60-Second Morning Brief'],
        [new Date(2026, 11, 30, 9, 0, 0), 'Trim Long Threads & Save Quota With /compact'],
        [new Date(2027, 0, 1, 9, 0, 0), 'Plan Once, Execute Fast With Orchestrator'],
      ]) {
        const wDrops = tuMod.getWeekDrops(null, tuMod.resolveAutoDrop(null, dt));
        if (wDrops.length !== 3 || wDrops.map((d) => d.daySlot).join(',') !== 'MON,WED,FRI') {
          throw new Error('Active week cohort for ' + dt.toDateString() + ' did not isolate exactly 3 MON/WED/FRI pills');
        }
        const testBanner = tuMod.buildWhatsNewBanner({
          el: (tag, props, kids) => {
            const node = fakeDoc.createElement(tag);
            if (props) {
              for (const [k, v] of Object.entries(props)) {
                if (k === 'className') node.className = v;
                else if (k === 'text') node.textContent = String(v);
                else if (k === 'id') node.id = String(v);
                else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
                else node.setAttribute(k, String(v));
              }
            }
            if (Array.isArray(kids)) kids.forEach((c) => c && node.appendChild(c));
            return node;
          },
          nowDate: dt,
          appState: { updates: { subscription: { dismissedWhatsNewId: '' } } },
          rerender: () => {},
          apiPost: async () => ({ ok: true }),
          reloadState: async () => {},
          dispatchPrompt: () => {},
        });
        if (!testBanner || findByClass(testBanner, 'agy-day-pill').length !== 3 || !collectText(testBanner).includes(expTitle)) {
          throw new Error('Week rollover banner failed for ' + dt.toDateString());
        }
      }
      // Manual day-pill click override check
      const bannerNode = findById(viewRoot, 'whats-new-banner');
      const pillButtons = findByClass(bannerNode, 'agy-day-pill');
      const friPill = pillButtons.find((p) => p.textContent === 'FRI');
      if (!friPill) throw new Error('Missing FRI pill button');
      friPill.listeners.click[0]({ target: friPill, preventDefault() {} });
      const manualBannerText = collectText(findById(viewRoot, 'whats-new-banner'));
      if (!manualBannerText.includes('Chain Sheets, Audit & Memo in One Pass')) {
        throw new Error('Manual FRI day-pill override failed: ' + manualBannerText.slice(0, 200));
      }
      tuMod.resetWhatsNewSelection();
      // Dismiss Monday (Dec 14) -> Monday hides, Wednesday (Dec 16) automatically appears fresh
      const mkDomEl = (tag, props, kids) => {
        const node = fakeDoc.createElement(tag);
        if (props) {
          for (const [k, v] of Object.entries(props)) {
            if (k === 'className') node.className = v;
            else if (k === 'text') node.textContent = String(v);
            else if (k === 'id') node.id = String(v);
            else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
            else node.setAttribute(k, String(v));
          }
        }
        if (Array.isArray(kids)) kids.forEach((c) => c && node.appendChild(c));
        return node;
      };
      const monCtx = {
        el: mkDomEl,
        nowDate: new Date(2026, 11, 14, 10, 0, 0),
        appState: { updates: { subscription: { dismissedWhatsNewId: '' } } },
        rerender: () => {},
        apiPost: async () => ({ ok: true }),
        reloadState: async () => {},
        dispatchPrompt: () => {},
      };
      const monBanner = tuMod.buildWhatsNewBanner(monCtx);
      if (!monBanner || !collectText(monBanner).includes('Build 16:9 Executive Decks')) {
        throw new Error('Expected Monday Slides banner on Dec 14');
      }
      await findById(monBanner, 'btn-dismiss-whats-new').listeners.click[0]({ preventDefault() {} });
      if (monCtx.appState.updates.subscription.dismissedWhatsNewId !== 'agy-2026-12-14-slides') {
        throw new Error('Expected dismissing Monday to record Monday drop id');
      }
      if (tuMod.buildWhatsNewBanner(monCtx) !== null) {
        throw new Error('Expected dismissed Monday banner to return null on Dec 14');
      }
      const wedBanner = tuMod.buildWhatsNewBanner({ ...monCtx, nowDate: new Date(2026, 11, 16, 10, 0, 0) });
      if (!wedBanner || !collectText(wedBanner).includes('Save Corrections Permanently With /learn')) {
        throw new Error('Expected Wednesday /learn banner to automatically re-appear on Dec 16 after Monday dismissal');
      }
      const wfSection = findById(viewRoot, 'hub-quick-workflows');
      if (!wfSection || findByClass(wfSection, 'agy-num-badge').length === 0 || findByClass(wfSection, 'agy-mini-thumb').length === 0) {
        throw new Error('My Hub quick workflows missing numbered SVG cards');
      }
      // Exercise dismissed state as well
      const dismissBtn = findById(viewRoot, 'btn-dismiss-whats-new');
      if (!dismissBtn || !dismissBtn.listeners.click || !dismissBtn.listeners.click.length) {
        throw new Error('Missing btn-dismiss-whats-new click handler');
      }
      await dismissBtn.listeners.click[0]({ target: dismissBtn, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 30));
      const dismissedText = collectText(viewRoot);
      if (dismissedText.includes('Unable to load My Hub') || findById(viewRoot, 'whats-new-banner') || !findById(viewRoot, 'btn-restore-whats-new')) {
        throw new Error('My Hub dismissed state VM render failed');
      }
      // Exercise Skills launcher in both ?entrypoint=sidebar and non-sidebar modes
      const toggleCalls = [];
      fakeWindow.sidecar = {
        ui: {
          toggleAuxPane: (arg) => toggleCalls.push(arg),
        },
      };
      fakeWindow.location.search = '?entrypoint=sidebar';
      btnSkills.listeners.click[0]({ target: btnSkills, preventDefault() {} });
      if (
        toggleCalls.length !== 1 ||
        toggleCalls[0].tabType !== 'sidecarView' ||
        toggleCalls[0].uri !== 'sidecar://agy-onboarding/agy-skill-manager/' ||
        !String(toastEl.textContent || '').includes('Opening Skills')
      ) {
        throw new Error('Sidebar Skills launcher did not call toggleAuxPane and show fallback toast: ' + toastEl.textContent);
      }
      toastEl.textContent = '';
      fakeWindow.location.search = '';
      btnSkills.listeners.click[0]({ target: btnSkills, preventDefault() {} });
      if (toggleCalls.length !== 2 || toggleCalls[1].uri !== 'sidecar://agy-onboarding/agy-skill-manager/' || toastEl.textContent) {
        throw new Error('Non-sidebar Skills launcher failed');
      }

      // Exercise Skills Hub (agy-skill-manager) Grid & List layouts in VM DOM
      const skillsUiRoot = path.join(plugins, 'agy-onboarding', 'sidecars', 'agy-skill-manager');
      const skBody = new FakeNode('body');
      const skRoot = new FakeNode('main'); skRoot.id = 'view-root';
      const skSub = new FakeNode('div'); skSub.id = 'header-sub';
      const skToast = new FakeNode('div'); skToast.id = 'toast';
      const skTop = new FakeNode('div'); skTop.id = 'topbar-actions';
      const skNew = new FakeNode('button'); skNew.id = 'btn-new-skill';
      const skSync = new FakeNode('button'); skSync.id = 'btn-sync-updates';
      const skRef = new FakeNode('button'); skRef.id = 'btn-refresh';
      [skRoot, skSub, skToast, skTop, skNew, skSync, skRef].forEach((n) => skBody.appendChild(n));
      const skDoc = {
        head: new FakeNode('head'),
        body: skBody,
        activeElement: null,
        documentElement: new FakeNode('html'),
        createElement: (t) => new FakeNode(t),
        createElementNS: (_ns, t) => new FakeNode(t),
        createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
        getElementById: (id) => findById(skBody, id),
        querySelector: (sel) => (sel.startsWith('.') ? findByClass(skBody, sel.slice(1))[0] || null : null),
        querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(skBody, sel.slice(1)) : []),
        addEventListener: () => {}
      };
      const skWindow = {
        location: { search: '' },
        localStorage: fakeStorage,
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        innerWidth: 1024,
        innerHeight: 768,
        addEventListener: () => {},
        removeEventListener: () => {},
        document: skDoc,
        URLSearchParams,
        fetch: async (url) => {
          const u = String(url || '');
          if (u.includes('/api/state')) {
            return {
              ok: true,
              text: async () => '{}',
              json: async () => ({
                ok: true,
                suiteVersion: '2.2.3',
                clawyMascotDataUri: 'data:image/png;base64,AA==',
                categories: [{
                  scope: 'suite',
                  plugin: 'agy-design-studio',
                  categoryId: 'agy-design-studio',
                  categoryLabel: 'Design & Spreadsheets',
                  chipLabel: 'Design',
                  pluginEnabled: true,
                  skills: [
                    {
                      id: 'slides',
                      plugin: 'agy-design-studio',
                      command: '/slides',
                      title: '16:9 Executive Presentation Decks',
                      subtitle: 'Responsive HTML/CSS slide decks with speaker notes & Save-to-PDF',
                      badge: 'Visual Deck',
                      highlightBadge: 'NEW \u00B7 Monday Drop',
                      enabled: true,
                      seedPrompt: '/slides Create a crisp 6-slide executive briefing deck',
                      skillMdPath: '/tmp/fake/slides/SKILL.md',
                      writable: false,
                      canFork: true
                    },
                    {
                      id: 'agy-sheets-pro',
                      plugin: 'agy-design-studio',
                      command: '/agy-sheets-pro',
                      title: 'Spreadsheet Auditor & Builder',
                      subtitle: 'Audit formulas and build 4-tab workbooks.',
                      badge: 'Spreadsheet Pro',
                      highlightBadge: '',
                      enabled: true,
                      seedPrompt: '/agy-sheets-pro Audit spreadsheet',
                      skillMdPath: '/tmp/fake/SKILL.md',
                      writable: false,
                      canFork: true
                    }
                  ]
                }]
              })
            };
          }
          return { ok: true, text: async () => '{}', json: async () => ({ ok: true }) };
        }
      };
      skWindow.window = skWindow;
      skWindow.self = skWindow;
      const vmCtxSkills = vm.createContext({
        window: skWindow, self: skWindow, document: skDoc, Node: FakeNode, HTMLElement: FakeNode,
        localStorage: fakeStorage, navigator: { clipboard: { writeText: async () => {} } },
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        URLSearchParams, Set, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean,
        encodeURIComponent, setTimeout, clearTimeout, console
      });
      for (const jsName of ['agy_showcase_ui.js', 'token_pill_ui.js', 'app.js']) {
        vm.runInContext(fs.readFileSync(path.join(skillsUiRoot, jsName), 'utf-8'), vmCtxSkills, { filename: jsName });
      }
      await new Promise((r) => setTimeout(r, 40));
      if (!findById(skRoot, 'btn-clawy-mascot-pill') || !findById(skRoot, 'skills-search-input') || !findById(skRoot, 'btn-clawy-inline') || !findById(skRoot, 'btn-clawy-live-top')) {
        throw new Error('Skills Hub missing top frosted Clawy Ask/Search pill controls');
      }
      if (findByClass(skRoot, 'agy-cat-grid').length === 0 || findByClass(skRoot, 'agy-mini-thumb').length === 0) {
        throw new Error('Skills Hub grid view missing numbered SVG cards');
      }
      if (
        findByAttr(skRoot, 'data-cta', 'share-agy-sheets-pro').length === 0 ||
        findByAttr(skRoot, 'data-cta', 'edit-prompt-agy-sheets-pro').length === 0 ||
        findByAttr(skRoot, 'data-cta', 'inspect-agy-sheets-pro').length === 0 ||
        findByAttr(skRoot, 'data-cta', 'copy-prompt-agy-sheets-pro').length === 0 ||
        findByAttr(skRoot, 'data-cta', 'try-agy-sheets-pro').length === 0
      ) {
        throw new Error('Skills Hub grid view missing preserved card actions');
      }
      const layoutToggle = findByAttr(skRoot, 'data-cta', 'toggle-layout')[0];
      if (!layoutToggle) throw new Error('Skills Hub missing layout toggle button');
      layoutToggle.listeners.click[0]({ target: layoutToggle, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 20));
      if (findByClass(skRoot, 'agy-cat-list').length === 0 || findByAttr(skRoot, 'data-cta', 'share-agy-sheets-pro').length === 0) {
        throw new Error('Skills Hub Detailed List layout toggle failed or dropped card actions');
      }

      // Exercise AGY Preview (agy-design-preview) behaviors A-F in VM DOM with PATH=""
      const pvUiRoot = path.join(plugins, 'agy-design-studio', 'sidecars', 'agy-design-preview');
      const pvBody = new FakeNode('body');
      const mkPv = (tag, id, cls) => { const n = new FakeNode(tag); if (id) n.id = id; if (cls) n.className = cls; return n; };
      const pvHeaderActions = mkPv('div', '', 'header-actions');
      const pvRefreshBtn = mkPv('button', 'refreshListBtn');
      const pvOpenConvBtn = mkPv('button', 'openConvBtn'); pvOpenConvBtn.hidden = true;
      const pvOpenBrowserBtn = mkPv('button', 'openBrowserBtn');
      const pvSaveBtn = mkPv('button', 'saveDownloadsBtn');
      const pvSubtitle = mkPv('p', 'previewSubtitle');
      [pvOpenConvBtn, pvRefreshBtn, pvOpenBrowserBtn, pvSaveBtn].forEach((n) => pvHeaderActions.appendChild(n));
      const pvFinderBar = mkPv('div', 'artifactFinderBar'); pvFinderBar.hidden = true;
      const pvPickerBtn = mkPv('button', 'artifactPickerBtn');
      const pvDropdown = mkPv('div', 'artifactDropdown'); pvDropdown.hidden = true;
      const pvPickerWrap = mkPv('div', '', 'artifact-picker-wrap');
      pvPickerWrap.appendChild(pvPickerBtn); pvPickerWrap.appendChild(pvDropdown);
      const pvSearchIn = mkPv('input', 'artifactSearchInput');
      const pvClearBtn = mkPv('button', 'clearSearchBtn'); pvClearBtn.hidden = true;
      const pvSortSel = mkPv('select', 'artifactSortSelect'); pvSortSel.value = 'newest';
      [pvPickerWrap, pvSearchIn, pvClearBtn, pvSortSel].forEach((n) => pvFinderBar.appendChild(n));
      const pvSaveBanner = mkPv('div', 'saveConfirmBanner'); pvSaveBanner.hidden = true;
      const pvSaveBadge = mkPv('span', 'saveConfirmBadge');
      const pvSavePath = mkPv('code', 'saveConfirmPath');
      const pvSaveTip = mkPv('span', 'saveConfirmTip');
      const pvCopyPathBtn = mkPv('button', 'copySavedPathBtn');
      const pvSaveHostBtn = mkPv('button', 'saveHostDownloadsBtn'); pvSaveHostBtn.hidden = true;
      const pvDismissSaveBtn = mkPv('button', 'dismissSaveBannerBtn');
      [pvSaveBadge, pvSavePath, pvSaveTip, pvCopyPathBtn, pvSaveHostBtn, pvDismissSaveBtn].forEach((n) => pvSaveBanner.appendChild(n));
      const pvErrBanner = mkPv('div', 'previewErrorBanner'); pvErrBanner.hidden = true;
      const pvErrBadge = mkPv('span', 'previewErrorBadge');
      const pvErrMsg = mkPv('span', 'previewErrorMessage');
      const pvReconnectBtn = mkPv('button', 'reconnectPreviewBtn'); pvReconnectBtn.hidden = true;
      const pvRetryErrBtn = mkPv('button', 'retryErrorBtn');
      const pvDismissErrBtn = mkPv('button', 'dismissErrorBannerBtn');
      [pvErrBadge, pvErrMsg, pvReconnectBtn, pvRetryErrBtn, pvDismissErrBtn].forEach((n) => pvErrBanner.appendChild(n));
      const pvUpdBanner = mkPv('div', 'updateNoticeBanner'); pvUpdBanner.hidden = true;
      const pvUpdBadge = mkPv('span', 'updateNoticeBadge');
      const pvUpdText = mkPv('span', 'updateNoticeText');
      const pvReloadUpdBtn = mkPv('button', 'reloadUpdatedBtn');
      const pvDismissUpdBtn = mkPv('button', 'dismissUpdateBannerBtn');
      [pvUpdBadge, pvUpdText, pvReloadUpdBtn, pvDismissUpdBtn].forEach((n) => pvUpdBanner.appendChild(n));
      const pvKindBar = mkPv('div', 'kindFilterBar');
      const pvTabsBar = mkPv('div', 'deliverableTabs');
      const pvEmpty = mkPv('div', 'emptyState');
      const pvStarterGrid = mkPv('div', 'starterGrid');
      pvEmpty.appendChild(pvStarterGrid);
      const pvFrame = mkPv('iframe', 'previewFrame'); pvFrame.hidden = true; pvFrame.srcdoc = '';
      const pvToast = mkPv('div', 'statusToast'); pvToast.hidden = true;
      [pvHeaderActions, pvSubtitle, pvFinderBar, pvSaveBanner, pvErrBanner, pvUpdBanner, pvKindBar, pvTabsBar, pvEmpty, pvFrame, pvToast].forEach((n) => pvBody.appendChild(n));

      const pvDocListeners = {};
      const pvWinListeners = {};
      const pvDoc = {
        readyState: 'complete',
        visibilityState: 'visible',
        head: new FakeNode('head'),
        body: pvBody,
        activeElement: null,
        documentElement: new FakeNode('html'),
        createElement: (t) => new FakeNode(t),
        createElementNS: (_ns, t) => new FakeNode(t),
        createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
        getElementById: (id) => findById(pvBody, id),
        querySelector: (sel) => (sel.startsWith('.') ? findByClass(pvBody, sel.slice(1))[0] || null : null),
        querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(pvBody, sel.slice(1)) : []),
        addEventListener: (ev, fn) => { (pvDocListeners[ev] = pvDocListeners[ev] || []).push(fn); }
      };

      let pvClockMs = 1700000000000;
      const pvDate = class extends Date {
        constructor(...a) { super(...(a.length ? a : [pvClockMs])); }
        static now() { return pvClockMs; }
        static parse(s) { return Date.parse(s); }
      };

      const baseNow = 1700000000000;
      const pvItemsInit = [
        { id: 'art-medicaid', kind: 'dashboard', title: 'Medicaid Lakehouse', fileName: 'medicaid.html', mtimeMs: baseNow - 1000, updatedAt: new Date(baseNow - 1000).toISOString() },
        { id: 'art-er', kind: 'dashboard', title: 'Vector ER Tracker', fileName: 'er.html', mtimeMs: baseNow - 5000, updatedAt: new Date(baseNow - 5000).toISOString() },
        { id: 'art-slides', kind: 'slides', title: 'Executive Slides', fileName: 'slides.html', mtimeMs: baseNow - 9000, updatedAt: new Date(baseNow - 9000).toISOString() },
      ];
      let pvListResponse = () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, deliverables: pvItemsInit, totalCount: 3, cap: 50, truncated: false }) });
      const deferredRenders = new Map();
      let pvRenderHandler = (id) => Promise.resolve({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, deliverable: pvItemsInit.find((x) => x.id === id), html: '<html>' + id + '</html>' }),
      });
      const pvToggleCalls = [];
      const pvWindow = {
        location: { origin: 'https://preview.local', search: '' },
        localStorage: fakeStorage,
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        innerWidth: 1024,
        innerHeight: 768,
        addEventListener: (ev, fn) => { (pvWinListeners[ev] = pvWinListeners[ev] || []).push(fn); },
        removeEventListener: () => {},
        document: pvDoc,
        open: () => null,
        sidecar: {
          fetch: async (url, opts) => {
            const u = String(url || '');
            if (u.includes('/api/deliverables')) return pvListResponse();
            if (u.includes('/api/render')) {
              const body = opts && opts.body ? JSON.parse(opts.body) : {};
              return pvRenderHandler(body.id);
            }
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          },
          ui: { toggleAuxPane: (arg) => pvToggleCalls.push(arg) }
        },
        URL,
        URLSearchParams,
      };
      pvWindow.window = pvWindow;
      pvWindow.self = pvWindow;
      const pvCtx = vm.createContext({
        window: pvWindow, self: pvWindow, document: pvDoc, Node: FakeNode, HTMLElement: FakeNode,
        localStorage: fakeStorage, navigator: { clipboard: { writeText: async () => {} } },
        URL, URLSearchParams, Set, Array, Object, JSON, Promise, Date: pvDate, Math, RegExp, Error, Number, String, Boolean,
        encodeURIComponent, setTimeout, clearTimeout, console
      });
      vm.runInContext(fs.readFileSync(path.join(pvUiRoot, 'app.js'), 'utf-8'), pvCtx, { filename: 'preview_app.js' });
      await new Promise((r) => setTimeout(r, 25));

      if (pvFrame.srcdoc !== '<html>art-medicaid</html>') {
        throw new Error('Preview init failed to render newest artifact: ' + pvFrame.srcdoc);
      }

      // Test C: Slow response for A must not overwrite faster response for B
      pvRenderHandler = (id) => new Promise((resolve) => { deferredRenders.set(id, resolve); });
      const erPill = pvTabsBar.children.find((b) => String(b.title || '').includes('Vector ER Tracker'));
      const slPill = pvTabsBar.children.find((b) => String(b.title || '').includes('Executive Slides'));
      if (!erPill || !slPill) throw new Error('Preview missing tab pills for ordering test');
      erPill.listeners.click[0]();
      slPill.listeners.click[0]();
      deferredRenders.get('art-slides')({
        ok: true, status: 200,
        text: async () => JSON.stringify({ ok: true, deliverable: pvItemsInit[2], html: '<html>slides-B</html>' }),
      });
      await new Promise((r) => setTimeout(r, 15));
      deferredRenders.get('art-er')({
        ok: true, status: 200,
        text: async () => JSON.stringify({ ok: true, deliverable: pvItemsInit[1], html: '<html>er-A-stale</html>' }),
      });
      await new Promise((r) => setTimeout(r, 15));
      if (pvFrame.srcdoc !== '<html>slides-B</html>') {
        throw new Error('Preview Gate C ordering guard failed: expected slides-B, got ' + pvFrame.srcdoc);
      }

      // Test B1: Render failure keeps active pill aligned with frame and surfaces visible error
      pvRenderHandler = async (id) => {
        if (id === 'art-medicaid') {
          return { ok: false, status: 500, text: async () => JSON.stringify({ ok: false, error: 'Corrupt HTML' }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, deliverable: pvItemsInit.find((x) => x.id === id), html: '<html>' + id + '</html>' }) };
      };
      const medPill = pvTabsBar.children.find((b) => String(b.title || '').includes('Medicaid Lakehouse'));
      medPill.listeners.click[0]();
      await new Promise((r) => setTimeout(r, 20));
      const activePillAfterErr = pvTabsBar.children.find((b) => b.className.includes('active'));
      if (pvErrBanner.hidden || !pvErrMsg.textContent.includes('HTTP 500') || !pvErrMsg.textContent.includes('Corrupt HTML')) {
        throw new Error('Preview Gate B failed to show error reason: ' + pvErrMsg.textContent);
      }
      if (pvFrame.srcdoc !== '<html>slides-B</html>' || !activePillAfterErr || !String(activePillAfterErr.title).includes('Executive Slides')) {
        throw new Error('Preview Gate B pill and frame disagreed after render failure');
      }

      // Test D: Manual Refresh keeps current selection when top item changes; jumps only when selected is gone
      pvRenderHandler = async (id) => ({
        ok: true, status: 200,
        text: async () => JSON.stringify({ ok: true, deliverable: { id, title: id, mtimeMs: baseNow }, html: '<html>' + id + '-refreshed</html>' }),
      });
      const pvItemsNewTop = [
        { id: 'art-top-new', kind: 'dashboard', title: 'Fresh Top Tracker', fileName: 'top.html', mtimeMs: baseNow + 2000, updatedAt: new Date(baseNow + 2000).toISOString() },
        pvItemsInit[0],
        pvItemsInit[1],
        pvItemsInit[2],
      ];
      pvListResponse = () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, deliverables: pvItemsNewTop, totalCount: 4, cap: 50, truncated: false }) });
      pvRefreshBtn.listeners.click[0]();
      await new Promise((r) => setTimeout(r, 20));
      if (pvFrame.srcdoc !== '<html>art-slides-refreshed</html>') {
        throw new Error('Preview Gate D manual refresh jumped away from existing selection: ' + pvFrame.srcdoc);
      }
      const pvItemsRemovedSelected = [pvItemsNewTop[0], pvItemsInit[0]];
      pvListResponse = () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, deliverables: pvItemsRemovedSelected, totalCount: 62, cap: 50, truncated: true }) });
      pvRefreshBtn.listeners.click[0]();
      await new Promise((r) => setTimeout(r, 20));
      if (pvFrame.srcdoc !== '<html>art-top-new-refreshed</html>') {
        throw new Error('Preview Gate D did not jump to newest when selected disappeared: ' + pvFrame.srcdoc);
      }
      // Test F: Cap disclosure in UI
      if (!pvSubtitle.textContent.includes('Showing newest 2 of 62')) {
        throw new Error('Preview Gate F cap notice missing: ' + pvSubtitle.textContent);
      }

      // Test A + E: Auto-refresh on focus (throttled), shows Update Notice instead of reloading under user, and surfaces restart error
      let listFetchesDuringThrottle = 0;
      const pvItemsDiskUpdated = [
        { id: 'art-top-new', kind: 'dashboard', title: 'Fresh Top Tracker', fileName: 'top.html', mtimeMs: baseNow + 9000, updatedAt: new Date(baseNow + 9000).toISOString() },
        pvItemsInit[0],
      ];
      pvListResponse = () => {
        listFetchesDuringThrottle += 1;
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, deliverables: pvItemsDiskUpdated, totalCount: 2, cap: 50, truncated: false }) };
      };
      pvClockMs += 5000;
      pvWinListeners.focus.forEach((fn) => fn());
      pvClockMs += 500; // within 4000ms throttle -> must NOT trigger a second list fetch
      pvWinListeners.focus.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 20));
      if (listFetchesDuringThrottle !== 1) {
        throw new Error('Preview Gate A throttle failed: expected 1 fetch, got ' + listFetchesDuringThrottle);
      }
      if (pvUpdBanner.hidden || !pvUpdText.textContent.includes('Newer version')) {
        throw new Error('Preview Gate A update banner did not appear on focus');
      }
      if (pvFrame.srcdoc !== '<html>art-top-new-refreshed</html>') {
        throw new Error('Preview Gate A auto-refresh reloaded iframe under user');
      }
      pvReloadUpdBtn.listeners.click[0]();
      await new Promise((r) => setTimeout(r, 20));
      if (!pvUpdBanner.hidden) {
        throw new Error('Preview Gate A update banner stayed visible after reload click');
      }
      pvClockMs += 5000;
      pvListResponse = () => ({ ok: false, status: 502, text: async () => 'plugin unavailable' });
      pvWinListeners.focus.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 20));
      if (pvErrBanner.hidden || !pvErrMsg.textContent.includes('HTTP 502') || !pvErrMsg.textContent.includes('Close and reopen Preview') || pvReconnectBtn.hidden) {
        throw new Error('Preview Gate E restart error / reconnect guidance missing: ' + pvErrMsg.textContent);
      }
      pvReconnectBtn.listeners.click[0]();
      if (pvToggleCalls.length !== 1 || pvToggleCalls[0].uri !== 'sidecar://agy-design-studio/agy-design-preview/') {
        throw new Error('Preview Gate E reconnect button did not invoke toggleAuxPane cleanly');
      }
      pvClockMs += 5000;
      pvListResponse = () => Promise.reject(new TypeError('Failed to fetch'));
      pvWinListeners.focus.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 20));
      if (pvErrBanner.hidden || !pvErrMsg.textContent.includes('Failed to fetch') || !pvErrMsg.textContent.includes('Close and reopen Preview')) {
        throw new Error('Preview Gate B/E network rejection error banner missing: ' + pvErrMsg.textContent);
      }
      console.log('RUNTIME_OK');
    `;

    const rtRes = spawnSync(process.execPath, ['--input-type=module'], {
      input: runtimeScript,
      env: {
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        TMPDIR: canaryTmp,
        TEMP: canaryTmp,
        TMP: canaryTmp,
        PATH: '', // Completely empty PATH — proves zero gcloud/python/git/cmd dependency!
      },
      encoding: 'utf-8',
    });

    const g9Issues = [];
    if (rtRes.status !== 0 || !String(rtRes.stdout || '').includes('RUNTIME_OK')) {
      const errDetail = (rtRes.error && rtRes.error.message ? rtRes.error.message + ' | ' : '') + (rtRes.stderr || rtRes.stdout || '');
      g9Issues.push(`Runtime error (exit ${rtRes.status}): ${errDetail.trim().slice(0, 220)}`);
    }
    const tmpAfterRuntime = fs.readdirSync(canaryTmp);
    const homeAfterRuntime = fs
      .readdirSync(fakeHome)
      .filter((n) => !(process.platform === 'win32' && n === 'AppData'));
    const geminiAfterRuntime = fs.readdirSync(path.join(fakeHome, '.gemini')).sort();
    const agySubEntries = fs.existsSync(path.join(fakeHome, '.gemini', 'antigravity'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'antigravity')).sort()
      : [];
    const agyPluginDataEntries = fs.existsSync(path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data')).sort()
      : [];
    if (tmpAfterRuntime.length > 0) g9Issues.push(`Runtime wrote to TMPDIR: ${tmpAfterRuntime.join(', ')}`);
    if (JSON.stringify(homeAfterRuntime) !== JSON.stringify(['.gemini'])) {
      g9Issues.push(`Runtime created $HOME clutter: ${homeAfterRuntime.join(', ')}`);
    }
    if (JSON.stringify(geminiAfterRuntime) !== JSON.stringify(['antigravity', 'config'])) {
      g9Issues.push(`Runtime wrote outside ~/.gemini/{config,antigravity}/: ${geminiAfterRuntime.join(', ')}`);
    }
    if (JSON.stringify(agySubEntries) !== JSON.stringify(['plugin_data'])) {
      g9Issues.push(`Unexpected ~/.gemini/antigravity/ entries: ${agySubEntries.join(', ')}`);
    }
    if (JSON.stringify(agyPluginDataEntries) !== JSON.stringify(['my-antigravity'])) {
      g9Issues.push(`Unexpected ~/.gemini/antigravity/plugin_data/ entries: ${agyPluginDataEntries.join(', ')}`);
    }

    recordGate(
      9,
      'Stripped-PATH Runtime Test (PATH="" · No gcloud/python/git)',
      g9Issues.length === 0,
      g9Issues.length
        ? g9Issues.join('; ')
        : 'My Hub + Preview (A-F VM checks) + Skills + Updates ran cleanly with PATH="" (0 /tmp writes)'
    );

    // --- Gate 10: Clean 1-Command Uninstall (`--purge-data`) Preserving User Personal Skills ---
    const rulesDir = path.join(fakeHome, '.gemini', 'config', 'rules');
    const personalSkillDir = path.join(fakeHome, '.gemini', 'config', 'skills', 'my-agency-checklist');
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.mkdirSync(personalSkillDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'my-voice-profile.md'), '# My Voice\n', 'utf-8');
    fs.writeFileSync(path.join(personalSkillDir, 'SKILL.md'), '---\nname: my-agency-checklist\n---\n', 'utf-8');

    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(SUITE_ROOT, 'scripts', 'uninstall-agy-suite.ps1'),
          '-TargetConfigDir',
          path.join(fakeHome, '.gemini', 'config'),
          '-PurgeMemoryData',
        ],
        { env: baseEnv, stdio: 'pipe' }
      );
    } else {
      execFileSync(
        'bash',
        [
          path.join(SUITE_ROOT, 'scripts', 'uninstall-agy-suite.sh'),
          '--target-config-dir',
          path.join(fakeHome, '.gemini', 'config'),
          '--purge-data',
        ],
        { env: baseEnv, stdio: 'pipe' }
      );
    }

    const g10Issues = [];
    const remainingPlugins = fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugins'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins'))
      : [];
    const remainingPluginData = fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data'))
      : [];
    const remainingAppPluginData = fs.existsSync(path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data'))
      ? fs.readdirSync(path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data'))
      : [];
    if (remainingPlugins.length > 0) g10Issues.push(`Leftover plugins: ${remainingPlugins.join(', ')}`);
    if (remainingPluginData.length > 0) g10Issues.push(`Leftover config/plugin_data: ${remainingPluginData.join(', ')}`);
    if (remainingAppPluginData.length > 0) g10Issues.push(`Leftover antigravity/plugin_data: ${remainingAppPluginData.join(', ')}`);
    if (fs.existsSync(path.join(rulesDir, 'my-voice-profile.md'))) {
      g10Issues.push('Leftover rules/my-voice-profile.md');
    }
    if (!fs.existsSync(path.join(personalSkillDir, 'SKILL.md'))) {
      g10Issues.push('User Personal Skill in ~/.gemini/config/skills/ was not preserved!');
    }

    recordGate(
      10,
      'Zero-Residue Uninstall (--purge-data) + Personal Skill Preservation',
      g10Issues.length === 0,
      g10Issues.length
        ? g10Issues.join('; ')
        : '0 AGY plugins, 0 AGY plugin_data folders, and 0 AGY rules remain; user Personal Skill preserved intact'
    );
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

async function main() {
  console.log('======================================================================');
  console.log('Generic AGY Plugin Suite — 10-Gate Zero-Footprint Audit');
  console.log('======================================================================');

  const allPluginEntries = walkFiles(PLUGINS_DIR);
  const allSuiteEntries = walkFiles(SUITE_ROOT);

  checkGate1(allPluginEntries);
  checkGate2(allPluginEntries);
  checkGate3(allPluginEntries);
  checkGate4(allSuiteEntries);
  checkGate5();
  checkGate6(allSuiteEntries);
  checkGate7(allSuiteEntries);
  await checkHermeticLifecycleGates();

  const failed = results.filter((r) => !r.passed);
  console.log('----------------------------------------------------------------------');
  if (failed.length > 0) {
    console.error(`FAILED ${failed.length} of ${results.length} Zero-Footprint gates.`);
    process.exit(1);
  }
  console.log(`ALL ${results.length}/${results.length} ZERO-FOOTPRINT GATES PASSED.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
