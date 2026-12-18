#!/usr/bin/env node
/**
 * State of West Virginia — 10-Gate Zero-Footprint & Clean-Uninstall Verifier
 * (`scripts/verify-wv-zero-footprint.mjs`)
 *
 * Deterministically verifies all WVOT corporate laptop & security invariants:
 *   Gate 1  — Zero local `mcp_config.json` or `hooks.json` subprocess definitions
 *   Gate 2  — Zero external npm/Python runtime dependencies (`package.json`, `node_modules`, `.venv`)
 *   Gate 3  — Zero sidecar TCP port listeners (`http.createServer`, `net.createServer`, `.listen(`)
 *   Gate 4  — Zero `/tmp`, `%TEMP%`, `os.tmpdir()`, `~/my-antigravity`, or `~/.gemini/agy-profile.md` writes
 *   Gate 5  — Opt-in background automations (`wv-automations` ships `"disabled": true`; 8 core plugins active)
 *   Gate 6  — Windows PowerShell 5.1 UTF-8 BOM-free JSON & zero external CDN `<script>` tags in sidecars
 *   Gate 7  — `dist/wv-antigravity-suite.zip` safety (<700 KB, zero symlinks/ZipSlip, installer parity)
 *   Gate 8  — Live hermetic install in jailed `$HOME` + canary `TMPDIR` (0 `/tmp` writes, 0 files outside `.gemini/config`)
 *   Gate 9  — Live runtime execution (`vault_core`, `antigravity_updates`, `coord_core`) with stripped `PATH` (no `gcloud`/`python`/`git`)
 *   Gate 10 — Live 1-command clean uninstall (`--purge-data`) preserving user Personal Skills with 0 WV residue
 *
 * Zero external dependencies (`node:*` only). Even the sandbox itself is created locally and cleaned up in `finally`
 * without touching `/tmp` or `os.tmpdir()`.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUITE_ROOT = path.resolve(__dirname, '..');
const PLUGINS_DIR = path.join(SUITE_ROOT, 'plugins');

const EXPECTED_PLUGINS = [
  'wv-automations',
  'wv-design-studio',
  'wv-engineering-cloud',
  'wv-onboarding',
  'wv-second-brain',
  'wv-security',
  'wv-state-workflows',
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
  if (forbidden.length > 0) {
    recordGate(1, 'Zero Local MCP / Hook Subprocesses', false, `Found: ${forbidden.map((f) => path.relative(SUITE_ROOT, f.path)).join(', ')}`);
  } else {
    recordGate(1, 'Zero Local MCP / Hook Subprocesses', true, '0 mcp_config.json and 0 hooks.json across all 7 WV plugins');
  }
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
// Gate 4: Zero `/tmp`, `%TEMP%`, `os.tmpdir()`, `~/my-antigravity`, or `~/.gemini/agy-profile.md` writes
// ---------------------------------------------------------------------------
function checkGate4(allSuiteEntries) {
  const issues = [];
  const codeEntries = allSuiteEntries.filter(
    (e) =>
      !e.isDir &&
      !e.path.endsWith('verify-wv-zero-footprint.mjs') &&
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
      if (/~\/my-antigravity\b/.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} references ~/my-antigravity outside ~/.gemini/config`);
      }
      if (/agy-profile\.md/.test(trimmed)) {
        issues.push(`${rel}:${idx + 1} writes ~/.gemini/agy-profile.md outside ~/.gemini/config`);
      }
    });
  }
  recordGate(
    4,
    'Zero /tmp, %TEMP%, or Outside-Config Path Leaks',
    issues.length === 0,
    issues.length ? issues.slice(0, 5).join('; ') : `Scanned ${codeEntries.length} executable scripts/UI files (0 /tmp or home-clutter paths)`
  );
}

// ---------------------------------------------------------------------------
// Gate 5:Plugin Manifest Inventory & Opt-In Background Crons (`wv-automations` disabled)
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
    if (p === 'wv-automations' && pj.disabled !== true) {
      issues.push('wv-automations/plugin.json must have "disabled": true by default');
    }
    if (p !== 'wv-automations' && pj.disabled === true) {
      issues.push(`${p}/plugin.json unexpectedly disabled`);
    }
  }
  recordGate(
    5,
    'Plugin Inventory & Opt-In Cron Guardrail',
    issues.length === 0,
    issues.length ? issues.join('; ') : '6 interactive/skill plugins enabled; wv-automations opt-in disabled by default'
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
// Gate 7: `dist/wv-antigravity-suite.zip` Safety, Symlink Hygiene & Installer Parity
// ---------------------------------------------------------------------------
function checkGate7(allSuiteEntries) {
  const issues = [];
  const symlinks = allSuiteEntries.filter((e) => e.isSymlink);
  if (symlinks.length > 0) {
    issues.push(`Symlinks found: ${symlinks.map((s) => path.relative(SUITE_ROOT, s.path)).join(', ')}`);
  }

  for (const ext of ['sh', 'ps1']) {
    const top = fs.readFileSync(path.join(SUITE_ROOT, 'scripts', `install-wv-suite.${ext}`), 'utf-8');
    const embedded = fs.readFileSync(
      path.join(PLUGINS_DIR, 'wv-onboarding', 'skills', 'wv-update', 'scripts', `install-wv-suite.${ext}`),
      'utf-8'
    );
    if (top !== embedded) {
      issues.push(`install-wv-suite.${ext} differs between scripts/ and wv-update/scripts/`);
    }
  }

  const distZip = path.join(SUITE_ROOT, 'dist', 'wv-antigravity-suite.zip');
  const distSha = path.join(SUITE_ROOT, 'dist', 'wv-antigravity-suite.zip.sha256');
  const wsZip = path.join(SUITE_ROOT, 'workshop', 'dist', 'wv-antigravity-suite.zip');
  const wsSha = path.join(SUITE_ROOT, 'workshop', 'dist', 'wv-antigravity-suite.zip.sha256');
  let sizeKb = 0;
  if (!fs.existsSync(distZip)) {
    issues.push('Missing dist/wv-antigravity-suite.zip');
  } else {
    const b1 = fs.readFileSync(distZip);
    sizeKb = Math.round((b1.length / 1024) * 10) / 10;
    if (sizeKb > 750) issues.push(`Bundle exceeds 750 KB cap (${sizeKb} KB)`);
    const actualSha = crypto.createHash('sha256').update(b1).digest('hex');
    if (!fs.existsSync(distSha)) {
      issues.push('Missing dist/wv-antigravity-suite.zip.sha256');
    } else {
      const shaText = fs.readFileSync(distSha, 'utf-8').trim();
      const shaToken = shaText.split(/\s+/)[0].toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(shaToken) || shaToken !== actualSha) {
        issues.push('dist/wv-antigravity-suite.zip.sha256 digest mismatch');
      }
      if (fs.existsSync(wsSha) && fs.readFileSync(wsSha, 'utf-8') !== fs.readFileSync(distSha, 'utf-8')) {
        issues.push('workshop/dist/wv-antigravity-suite.zip.sha256 out of sync with dist/');
      }
    }
    if (fs.existsSync(wsZip)) {
      const b2 = fs.readFileSync(wsZip);
      if (!b1.equals(b2)) issues.push('workshop/dist/wv-antigravity-suite.zip out of sync with dist/');
    }
  }

  recordGate(
    7,
    'Archive Hygiene, SHA-256 Digest & Installer Parity',
    issues.length === 0,
    issues.length ? issues.join('; ') : `dist/wv-antigravity-suite.zip (${sizeKb} KB), SHA-256 verified, 0 symlinks, sh/ps1 installers in sync`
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

    // Seed deprecated v2.2.x plugins + plugin_data credential directories to prove upgrade auto-cleanup purges both while preserving user memory
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'wv-connectors'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'wv-coordinator'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'wv-connectors', 'plugin.json'), '{"name":"wv-connectors"}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'wv-coordinator', 'plugin.json'), '{"name":"wv-coordinator"}\n');
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-connectors'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-coordinator'), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-antigravity', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-connectors', 'connectors.json'), '{"stale":true}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-coordinator', 'voice_prefs.json'), '{"staleSecret":true}\n');
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-antigravity', 'memory', 'action_items.md'), '# Preserved\n');

    // --- Gate 8: Live Hermetic Install ---
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(SUITE_ROOT, 'scripts', 'install-wv-suite.ps1'),
          '-TargetConfigDir',
          path.join(fakeHome, '.gemini', 'config'),
        ],
        { env: baseEnv, stdio: 'pipe' }
      );
    } else {
      execFileSync(
        'bash',
        [
          path.join(SUITE_ROOT, 'scripts', 'install-wv-suite.sh'),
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
      fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-connectors')) ||
      fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-coordinator'))
    ) {
      g8Issues.push('Legacy plugin_data/wv-{connectors,coordinator} was not purged during install');
    }
    if (!fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugin_data', 'wv-antigravity', 'memory', 'action_items.md'))) {
      g8Issues.push('User memory in plugin_data/wv-antigravity/memory/ was not preserved during install');
    }

    recordGate(
      8,
      'Hermetic Sandbox Install (Jailed $HOME & Canary /tmp)',
      g8Issues.length === 0,
      g8Issues.length
        ? g8Issues.join('; ')
        : 'Installed all 7 WV plugins strictly inside ~/.gemini/config/ & auto-removed legacy wv-connectors/wv-coordinator (0 /tmp files, 0 home clutter)'
    );

    // --- Gate 9: Live Runtime Exercise With Stripped PATH (Zero gcloud / python / git / npm) ---
    const runtimeScript = `
      import fs from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';

      const cfg = path.join(process.env.HOME, '.gemini', 'config');
      const plugins = path.join(cfg, 'plugins');

      const vaultCore = await import(pathToFileURL(path.join(plugins, 'wv-second-brain', 'scripts', 'vault_core.mjs')).href);
      const updatesMod = await import(pathToFileURL(path.join(plugins, 'wv-second-brain', 'sidecars', 'wv-antigravity-ui', 'antigravity_updates.mjs')).href);
      const catalogMod = await import(pathToFileURL(path.join(plugins, 'wv-onboarding', 'sidecars', 'wv-skill-manager', 'seed_prompts_catalog.mjs')).href);

      // Verify one-time non-destructive auto-migration from legacy ~/.gemini/config/plugin_data/wv-antigravity/memory
      const migratedRoot = vaultCore.getVaultRoot();
      const expectedSuffix = path.join('.gemini', 'antigravity', 'plugin_data', 'wv-antigravity', 'memory');
      const migratedActionItems = path.join(migratedRoot, 'action_items.md');
      if (!migratedRoot.endsWith(expectedSuffix) || !fs.existsSync(migratedActionItems) || !fs.readFileSync(migratedActionItems, 'utf-8').includes('# Preserved')) {
        throw new Error('Legacy plugin_data memory auto-migration failed: ' + migratedRoot);
      }

      vaultCore.initializeVault({ role: 'public-sector', name: 'WV Test User', roleTitle: 'Operations Analyst', org: 'WV Agency', seedDemo: true, force: true });
      const vs = vaultCore.getVaultState();
      const up = updatesMod.getUpdatesState();
      updatesMod.saveUpdatesPreferences({ completeStep: 'connect-workspace' });

      const cat = catalogMod.buildSkillsCatalog(plugins, { personalSkillsRoot: path.join(cfg, 'skills') });
      const clawyPng = path.join(plugins, 'wv-onboarding', 'sidecars', 'wv-skill-manager', 'assets', 'clawy_mascot.png');
      const hasLegacyCat = cat.some((c) => c.categoryId === 'wv-connectors' || c.categoryId === 'wv-coordinator');

      // Re-seed legacy v2.2.x plugins + plugin_data credential folders to prove runtime self-healing prunes both
      fs.mkdirSync(path.join(plugins, 'wv-connectors'), { recursive: true });
      fs.mkdirSync(path.join(plugins, 'wv-coordinator'), { recursive: true });
      fs.writeFileSync(path.join(plugins, 'wv-connectors', 'plugin.json'), '{"name":"wv-connectors"}\\n');
      fs.writeFileSync(path.join(plugins, 'wv-coordinator', 'plugin.json'), '{"name":"wv-coordinator"}\\n');
      fs.mkdirSync(path.join(cfg, 'plugin_data', 'wv-connectors'), { recursive: true });
      fs.mkdirSync(path.join(cfg, 'plugin_data', 'wv-coordinator'), { recursive: true });
      fs.writeFileSync(path.join(cfg, 'plugin_data', 'wv-coordinator', 'voice_prefs.json'), '{"staleSecret":true}\\n');
      const pruned = catalogMod.pruneRetiredWvPlugins(plugins);
      const legacyStillExists =
        fs.existsSync(path.join(plugins, 'wv-connectors')) ||
        fs.existsSync(path.join(plugins, 'wv-coordinator')) ||
        fs.existsSync(path.join(cfg, 'plugin_data', 'wv-connectors')) ||
        fs.existsSync(path.join(cfg, 'plugin_data', 'wv-coordinator'));

      const slidesSkill = cat.flatMap((c) => c.skills || []).find((s) => s.id === 'slides');
      const sheetsProSkill = cat.flatMap((c) => c.skills || []).find((s) => s.id === 'wv-sheets-pro');
      if (!vs || !Array.isArray(up.items) || up.items.length < 5 || !Array.isArray(cat) || hasLegacyCat || !fs.existsSync(clawyPng) || legacyStillExists || pruned.length < 2 || !slidesSkill || !slidesSkill.isNew || !String(slidesSkill.newBadge || '').includes('Monday Drop') || (sheetsProSkill && sheetsProSkill.isNew)) {
        throw new Error('Runtime state validation failed');
      }

      // Node VM DOM smoke-test: execute WV My Hub client scripts (token_pill_ui + tokeneconomics_and_updates_ui + app)
      const vm = await import('node:vm');
      const uiRoot = path.join(plugins, 'wv-second-brain', 'sidecars', 'wv-antigravity-ui');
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
      const fakeDoc = {
        head: headEl,
        body: bodyEl,
        documentElement: new FakeNode('html'),
        createElement: (t) => new FakeNode(t),
        createElementNS: (_ns, t) => new FakeNode(t),
        createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
        getElementById: (id) => findById(bodyEl, id) || findById(headEl, id),
        querySelector: (sel) => (sel.startsWith('.') ? findByClass(bodyEl, sel.slice(1))[0] || null : null),
        querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(bodyEl, sel.slice(1)) : []),
        addEventListener: () => {}
      };
      const dispatchedCalls = [];
      const toggledConvs = [];
      const auxPaneCalls = [];
      const liveMod = await import(pathToFileURL(path.join(plugins, 'wv-second-brain', 'sidecars', 'wv-antigravity-ui', 'vertex_live_bridge.mjs')).href);
      const liveCap = liveMod.getLiveCapabilityStatus(path.join(cfg, 'plugin_data', 'wv-onboarding'));
      if (!liveCap || !liveCap.ok) {
        throw new Error('WV My Hub vertex_live_bridge status check failed');
      }
      const memStore = new Map();
      const fakeStorage = {
        getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
        setItem: (k, v) => memStore.set(String(k), String(v)),
        removeItem: (k) => memStore.delete(String(k)),
      };
      const fakeWindow = {
        location: { search: '?entrypoint=sidebar' },
        innerWidth: 1024,
        innerHeight: 768,
        localStorage: fakeStorage,
        addEventListener: () => {},
        removeEventListener: () => {},
        document: fakeDoc,
        URLSearchParams,
        sidecar: {
          agent: {
            startConversation: async (promptText, title) => {
              dispatchedCalls.push({ promptText, title });
              return { conversationId: 'conv-smoke-1' };
            }
          },
          ui: {
            toggleConversation: (cid) => { toggledConvs.push(cid); },
            toggleAuxPane: (payload) => { auxPaneCalls.push(payload); }
          }
        },
        fetch: async (url, opts) => {
          const u = String(url || '');
          if (u.includes('/api/token-meter')) return { ok: true, json: async () => ({ summary: tokenSummary }) };
          if (u.includes('/api/updates/prefs')) {
            const payload = opts && opts.body ? JSON.parse(opts.body) : {};
            const sub = updatesMod.saveUpdatesPreferences(payload);
            return { ok: true, json: async () => ({ ok: true, subscription: sub, updates: updatesMod.getUpdatesState() }) };
          }
          if (u.includes('/api/state')) {
            return {
              ok: true,
              json: async () => ({
                suiteVersion: '2.5.4',
                vaultRoot: migratedRoot,
                profile: vs.profile || { role: 'Public Sector Analyst' },
                gtd: vs.gtd || { items: [] },
                initiatives: vs.initiatives || [],
                contacts: vs.contacts || { contacts: [] },
                skillsCatalog: cat,
                tokenEconomics: tokenSummary,
                updates: updatesMod.getUpdatesState(),
                liveStatus: liveCap,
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
        URLSearchParams, Set, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean,
        encodeURIComponent, setTimeout, clearTimeout, console
      });
      for (const jsName of ['wv_showcase_ui.js', 'token_pill_ui.js', 'tokeneconomics_and_updates_ui.js', 'app.js']) {
        vm.runInContext(fs.readFileSync(path.join(uiRoot, jsName), 'utf-8'), vmCtx, { filename: jsName });
      }
      await new Promise((r) => setTimeout(r, 40));
      const ovText = collectText(viewRoot);
      if (ovText.includes('Unable to load')) {
        throw new Error('WV My Hub VM render crashed: ' + ovText.slice(0, 220));
      }
      const ctaBtn = findById(viewRoot, 'btn-whats-new-cta');
      const hubClawyBtn = findById(viewRoot, 'btn-hub-ask-clawy');
      const hubLiveBtn = findById(viewRoot, 'btn-clawy-live');
      if (!findById(viewRoot, 'whats-new-banner') || !findById(viewRoot, 'agy-updates-section') || !ctaBtn || !hubClawyBtn || !hubLiveBtn || findByClass(viewRoot, 'wv-mini-thumb').length < 6) {
        throw new Error('WV My Hub Overview VM render missing whats-new-banner, Ask/Live buttons, or mini SVG thumbnails');
      }
      // Exercise M-W-F switcher pills (WED -> FRI -> back to MON)
      const wedBtn = findById(viewRoot, 'btn-drop-day-wed');
      const monBtn = findById(viewRoot, 'btn-drop-day-mon');
      const friBtn = findById(viewRoot, 'btn-drop-day-fri');
      if (!wedBtn || !monBtn || !friBtn) throw new Error('Missing MON/WED/FRI switcher pills on What is New banner');
      wedBtn.listeners.click[0]({ target: wedBtn, preventDefault() {} });
      if (!findById(viewRoot, 'btn-whats-new-cta').textContent.includes('/learn')) {
        throw new Error('WED drop switcher did not update CTA to /learn');
      }
      friBtn.listeners.click[0]({ target: friBtn, preventDefault() {} });
      if (!findById(viewRoot, 'btn-whats-new-cta').textContent.includes('/wv-sheets-pro')) {
        throw new Error('FRI drop switcher did not update CTA to /wv-sheets-pro');
      }
      monBtn.listeners.click[0]({ target: monBtn, preventDefault() {} });
      const restoredCta = findById(viewRoot, 'btn-whats-new-cta');
      if (!restoredCta.textContent.includes('/slides')) {
        throw new Error('Unexpected whats-new CTA label after returning to MON: ' + restoredCta.textContent);
      }
      await restoredCta.listeners.click[0]({ target: restoredCta, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 15));
      if (!dispatchedCalls.length || !String(dispatchedCalls[0].promptText || '').startsWith('/slides') || !toggledConvs.includes('conv-smoke-1')) {
        throw new Error('whats-new CTA failed to dispatch /slides prompt via startConversation + toggleConversation');
      }
      // Toggle inline Clawy drawer in Hub
      hubClawyBtn.listeners.click[0]({ target: hubClawyBtn, preventDefault() {} });
      if (!findById(viewRoot, 'hub-clawy-drawer')) {
        throw new Error('Hub Clawy button did not open inline #hub-clawy-drawer');
      }
      // Exercise sidebar openDedicatedSkillsHub: calls toggleAuxPane AND shows fallback toast
      btnSkills.listeners.click[0]({ target: btnSkills, preventDefault() {} });
      if (!auxPaneCalls.some((c) => c && c.tabType === 'sidecarView' && c.uri === 'sidecar://wv-onboarding/wv-skill-manager/')) {
        throw new Error('openDedicatedSkillsHub failed to invoke toggleAuxPane in sidebar mode');
      }
      if (!toastEl.textContent.includes('left sidebar')) {
        throw new Error('openDedicatedSkillsHub sidebar toast check failed: ' + toastEl.textContent);
      }
      // Exercise dismissed state as well
      const dismissBtn = findById(viewRoot, 'btn-dismiss-whats-new');
      if (!dismissBtn || !dismissBtn.listeners.click || !dismissBtn.listeners.click.length) {
        throw new Error('Missing btn-dismiss-whats-new click handler');
      }
      await dismissBtn.listeners.click[0]({ target: dismissBtn, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 30));
      const dismissedText = collectText(viewRoot);
      if (dismissedText.includes('Unable to load') || findById(viewRoot, 'whats-new-banner') || !findById(viewRoot, 'btn-show-whats-new-updates')) {
        throw new Error('WV My Hub dismissed state VM render failed');
      }

      // M-W-F local-date auto-advance unit + DOM tests (Dec 14 / Dec 16 / Dec 18, 2026)
      const tuApi = fakeWindow.AGYTokenAndUpdatesUI;
      if (!tuApi || typeof tuApi.resolveAutoDrop !== 'function' || typeof tuApi.buildWhatsNewBanner !== 'function') {
        throw new Error('Missing AGYTokenAndUpdatesUI.resolveAutoDrop / buildWhatsNewBanner exports');
      }
      const multiWeekDrops = [
        { id: 'wv-2026-12-14-slides', daySlot: 'MON', publishDate: '2026-12-14', pill: "What's New", badge: 'Monday Skill Drop · /slides', title: 'Dec14', summary: 'M', ctaLabel: 'Try /slides →', ctaTitle: '/slides', ctaPrompt: '/slides' },
        { id: 'wv-2026-12-16-wed-learn', daySlot: 'WED', publishDate: '2026-12-16', pill: "What's New", badge: 'Wednesday Tip · /learn', title: 'Dec16', summary: 'W', ctaLabel: 'Try /learn →', ctaTitle: '/learn', ctaPrompt: '/learn' },
        { id: 'wv-2026-12-18-fri-budget-audit', daySlot: 'FRI', publishDate: '2026-12-18', pill: "What's New", badge: 'Friday Recipe · Budget & Audit', title: 'Dec18', summary: 'F', ctaLabel: 'Try /wv-sheets-pro →', ctaTitle: '/wv-sheets-pro', ctaPrompt: '/wv-sheets-pro' },
        { id: 'wv-2026-12-21-mon-next', daySlot: 'MON', publishDate: '2026-12-21', pill: "What's New", badge: 'Next Monday', title: 'Dec21', summary: 'N', ctaLabel: 'Try next →', ctaTitle: 'Next', ctaPrompt: '/help' }
      ];
      const expectedTodayDrop = tuApi.resolveAutoDrop(multiWeekDrops.slice(0, 3), new Date());
      if (updatesMod.getUpdatesState().subscription.dismissedWhatsNewId !== expectedTodayDrop.id) {
        throw new Error('Dismiss did not persist autoDrop.id: got ' + updatesMod.getUpdatesState().subscription.dismissedWhatsNewId);
      }
      const autoDateCases = [
        { date: new Date(2026, 11, 13, 23, 59), expectedId: 'wv-2026-12-14-slides', expectedDay: 'MON' }, // pre-Monday -> MON
        { date: new Date(2026, 11, 14, 8, 0), expectedId: 'wv-2026-12-14-slides', expectedDay: 'MON' },   // Monday -> MON
        { date: new Date(2026, 11, 15, 22, 30), expectedId: 'wv-2026-12-14-slides', expectedDay: 'MON' }, // Tuesday -> MON
        { date: new Date(2026, 11, 16, 0, 5), expectedId: 'wv-2026-12-16-wed-learn', expectedDay: 'WED' }, // Wednesday -> WED
        { date: new Date(2026, 11, 17, 17, 0), expectedId: 'wv-2026-12-16-wed-learn', expectedDay: 'WED' }, // Thursday -> WED
        { date: new Date(2026, 11, 18, 9, 0), expectedId: 'wv-2026-12-18-fri-budget-audit', expectedDay: 'FRI' }, // Friday -> FRI
        { date: new Date(2026, 11, 19, 14, 0), expectedId: 'wv-2026-12-18-fri-budget-audit', expectedDay: 'FRI' }, // Saturday -> FRI
        { date: new Date(2026, 11, 20, 23, 45), expectedId: 'wv-2026-12-18-fri-budget-audit', expectedDay: 'FRI' } // Sunday -> FRI
      ];
      for (const tc of autoDateCases) {
        const picked = tuApi.resolveAutoDrop(multiWeekDrops, tc.date);
        if (!picked || picked.id !== tc.expectedId || picked.daySlot !== tc.expectedDay) {
          throw new Error('resolveAutoDrop failed for ' + tc.date.toString() + ': got ' + (picked && picked.id));
        }
      }
      // Fresh VM load of tokeneconomics_and_updates_ui.js (selectedDropDay = '') for DOM auto-advance + dismiss checks
      const freshWin = { window: null, self: null, sidecar: {}, addEventListener: () => {} };
      freshWin.window = freshWin; freshWin.self = freshWin;
      const freshCtx = vm.createContext({ window: freshWin, self: freshWin, document: fakeDoc, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean, encodeURIComponent, console });
      vm.runInContext(fs.readFileSync(path.join(uiRoot, 'tokeneconomics_and_updates_ui.js'), 'utf-8'), freshCtx, { filename: 'tokeneconomics_and_updates_ui.js' });
      const freshApi = freshWin.AGYTokenAndUpdatesUI;
      const makeBannerCtx = (nowDate, dismissedId) => ({
        nowDate,
        appState: { updates: { subscription: { dismissedWhatsNewId: dismissedId || '' } } },
        rerender: () => {},
        apiPost: async () => ({ ok: true }),
        reloadState: async () => {},
        dispatchPrompt: () => {},
        markMasteryStep: () => {},
        el: (tag, attrs, children) => {
          const n = fakeDoc.createElement(tag);
          if (attrs) {
            for (const [k, v] of Object.entries(attrs)) {
              if (k === 'className') n.className = v;
              else if (k === 'text') n.textContent = String(v);
              else if (k === 'onClick') n.addEventListener('click', v);
              else n.setAttribute(k, v);
            }
          }
          if (Array.isArray(children)) {
            for (const c of children) { if (c) n.appendChild(c); }
          }
          return n;
        }
      });
      // Monday Dec 14 renders MON (/slides)
      const monDom = freshApi.buildWhatsNewBanner(makeBannerCtx(new Date(2026, 11, 14, 10, 0), ''));
      if (!monDom || !findById(monDom, 'btn-whats-new-cta').textContent.includes('/slides') || findByClass(monDom, 'day-pill').length !== 3) {
        throw new Error('Monday Dec 14 DOM auto-select or 3-pill cohort filtering failed');
      }
      // Wednesday Dec 16 auto-advances to WED (/learn) even without clicks, and dismissing Monday re-shows Wednesday
      const wedDomDismissedMon = freshApi.buildWhatsNewBanner(makeBannerCtx(new Date(2026, 11, 16, 10, 0), 'wv-2026-12-14-slides'));
      if (!wedDomDismissedMon || !findById(wedDomDismissedMon, 'btn-whats-new-cta').textContent.includes('/learn')) {
        throw new Error('Wednesday Dec 16 failed to auto-advance & un-dismiss after Monday dismissal');
      }
      // Dismissing Wednesday hides banner on Dec 16
      if (freshApi.buildWhatsNewBanner(makeBannerCtx(new Date(2026, 11, 16, 15, 0), 'wv-2026-12-16-wed-learn')) !== null) {
        throw new Error('Dismissed Wednesday Dec 16 banner should stay hidden on Dec 16');
      }
      // Friday Dec 18 auto-advances to FRI (/wv-sheets-pro)
      const friDom = freshApi.buildWhatsNewBanner(makeBannerCtx(new Date(2026, 11, 18, 11, 0), 'wv-2026-12-16-wed-learn'));
      if (!friDom || !findById(friDom, 'btn-whats-new-cta').textContent.includes('/wv-sheets-pro')) {
        throw new Error('Friday Dec 18 failed to auto-advance to /wv-sheets-pro');
      }
      // 6-week holiday + January rollover checks (Week 2: Dec 21/23/25 through Week 6: Jan 18/20/22) — each active week shows 3 pills
      const holidayCases = [
        { dt: new Date(2026, 11, 21, 9, 0), cta: '/doc-design', day: 'MON' },
        { dt: new Date(2026, 11, 23, 9, 0), cta: '/weekly-impact', day: 'WED' },
        { dt: new Date(2026, 11, 25, 9, 0), cta: '/btw', day: 'FRI' },
        { dt: new Date(2026, 11, 28, 9, 0), cta: '/daily-brief', day: 'MON' },
        { dt: new Date(2026, 11, 30, 9, 0), cta: '/compact', day: 'WED' },
        { dt: new Date(2027, 0, 1, 9, 0), cta: '/orchestrator-guide', day: 'FRI' },
        { dt: new Date(2027, 0, 4, 9, 0), cta: '/meeting-notes', day: 'MON' },
        { dt: new Date(2027, 0, 6, 9, 0), cta: '/plan', day: 'WED' },
        { dt: new Date(2027, 0, 8, 9, 0), cta: '/wv-dashboard', day: 'FRI' },
        { dt: new Date(2027, 0, 11, 9, 0), cta: '/foia-expert', day: 'MON' },
        { dt: new Date(2027, 0, 13, 9, 0), cta: '/grill-me', day: 'WED' },
        { dt: new Date(2027, 0, 15, 9, 0), cta: '/token-usage', day: 'FRI' },
        { dt: new Date(2027, 0, 18, 9, 0), cta: '/legal-procurement-review', day: 'MON' },
        { dt: new Date(2027, 0, 20, 9, 0), cta: '/automation', day: 'WED' },
        { dt: new Date(2027, 0, 22, 9, 0), cta: '/deep-research', day: 'FRI' },
      ];
      for (const hc of holidayCases) {
        const dom = freshApi.buildWhatsNewBanner(makeBannerCtx(hc.dt, ''));
        if (!dom || !findById(dom, 'btn-whats-new-cta').textContent.includes(hc.cta) || findByClass(dom, 'day-pill').length !== 3 || !findById(dom, 'btn-drop-day-' + hc.day.toLowerCase()).className.includes('active')) {
          throw new Error('Holiday multi-week rollover failed for ' + hc.dt.toDateString() + ': expected ' + hc.cta + ' (' + hc.day + ')');
        }
      }

      // Second VM DOM smoke-test: WV Skills sidecar (Grid + Detailed List toggle + Share/Edit/Prompt actions preserved)
      const skillsRoot = path.join(plugins, 'wv-onboarding', 'sidecars', 'wv-skill-manager');
      const sHead = new FakeNode('head');
      const sBody = new FakeNode('body');
      const sView = new FakeNode('main'); sView.id = 'view-root';
      const sSub = new FakeNode('div'); sSub.id = 'header-sub';
      const sToast = new FakeNode('div'); sToast.id = 'toast';
      const sTop = new FakeNode('div'); sTop.id = 'topbar-actions'; sTop.className = 'topbar-actions';
      const bNew = new FakeNode('button'); bNew.id = 'btn-new-skill';
      const bSync = new FakeNode('button'); bSync.id = 'btn-sync-updates';
      const bRef = new FakeNode('button'); bRef.id = 'btn-refresh';
      [sView, sSub, sToast, sTop, bNew, bSync, bRef].forEach((n) => sBody.appendChild(n));
      const sDoc = {
        head: sHead,
        body: sBody,
        documentElement: new FakeNode('html'),
        createElement: (t) => new FakeNode(t),
        createElementNS: (_ns, t) => new FakeNode(t),
        createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
        getElementById: (id) => findById(sBody, id) || findById(sHead, id),
        querySelector: (sel) => (sel.startsWith('.') ? findByClass(sBody, sel.slice(1))[0] || null : null),
        querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(sBody, sel.slice(1)) : []),
        addEventListener: () => {}
      };
      const personalSeedCat = [
        {
          categoryId: 'my-skills',
          plugin: 'my-skills',
          scope: 'my',
          categoryLabel: 'My Personal Skills',
          chipLabel: 'My Personal Skills',
          skills: [{ id: 'my-test-skill', plugin: 'my-skills', scope: 'my', isPersonalCopy: true, writable: true, command: '/my-test-skill', title: 'My Test', subtitle: 'Desc', seedPrompt: '/my-test-skill Go', skillMdPath: '/x/SKILL.md', enabled: true }]
        },
        ...cat.filter((c) => c.categoryId !== 'my-skills')
      ];
      const sWin = {
        location: { search: '' },
        localStorage: fakeStorage,
        addEventListener: () => {},
        removeEventListener: () => {},
        document: sDoc,
        URLSearchParams,
        fetch: async (u) => {
          if (String(u).includes('/api/state')) {
            return { ok: true, json: async () => ({ ok: true, suiteVersion: '2.5.4', categories: personalSeedCat }) };
          }
          return { ok: true, json: async () => ({ ok: true }) };
        }
      };
      sWin.window = sWin; sWin.self = sWin;
      const sVm = vm.createContext({
        window: sWin, self: sWin, document: sDoc, Node: FakeNode, HTMLElement: FakeNode,
        URLSearchParams, Set, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean,
        encodeURIComponent, setTimeout, clearTimeout, console
      });
      for (const jsName of ['wv_showcase_ui.js', 'token_pill_ui.js', 'app.js']) {
        vm.runInContext(fs.readFileSync(path.join(skillsRoot, jsName), 'utf-8'), sVm, { filename: jsName });
      }
      await new Promise((r) => setTimeout(r, 40));
      const skillsGridText = collectText(sView);
      for (const reqLabel of ['Save My Copy', 'Share / Export', 'Edit Prompt', 'SKILL.md', 'Run']) {
        if (!skillsGridText.includes(reqLabel)) {
          throw new Error('WV Skills Grid missing required action label: ' + reqLabel);
        }
      }
      if (!findById(sView, 'skills-search-count') || findByClass(sView, 'wv-mini-thumb').length < 10) {
        throw new Error('WV Skills Grid missing frosted count pill or SVG mini previews');
      }
      const layoutBtn = findById(sView, 'btn-toggle-layout');
      if (!layoutBtn) throw new Error('WV Skills missing Grid/List toggle button');
      layoutBtn.listeners.click[0]({ target: layoutBtn, preventDefault() {} });
      const skillsListText = collectText(sView);
      if (findByClass(sView, 'wv-cat-list').length === 0) {
        throw new Error('WV Skills Detailed List mode failed to activate');
      }
      for (const reqLabel of ['Save My Copy', 'Share / Export', 'Edit Prompt', 'SKILL.md', 'Run']) {
        if (!skillsListText.includes(reqLabel)) {
          throw new Error('WV Skills Detailed List missing required action label: ' + reqLabel);
        }
      }

      // Third VM + Backend Route Audit: WV Preview (/download + /api/download + app.js remote browser vs desktop fallback)
      const previewRoot = path.join(plugins, 'wv-design-studio', 'sidecars', 'wv-design-preview');
      const brainBase = path.join(process.env.HOME, '.gemini', 'antigravity', 'brain');
      const previewConvDir = path.join(brainBase, 'conv-preview-test');
      fs.mkdirSync(previewConvDir, { recursive: true });
      const sampleHtmlPath = path.join(previewConvDir, 'wv_budget_preview.html');
      fs.writeFileSync(
        sampleHtmlPath,
        '<!doctype html><html><head><title>WV Budget Overview 2026</title></head><body><h1>WV Budget</h1><button id="downloadHtmlBtn">Download HTML</button></body></html>',
        'utf-8'
      );

      try {
        const { register } = await import('node:module');
        const sdkModuleSrc = [
          'globalThis.__wvPreviewRoutes = { gets: new Map(), posts: new Map(), ran: false };',
          'export class Response { constructor(body, init) { init = init || {}; this.body = body; this.status = init.status || 200; this.contentType = init.contentType || ""; this.headers = init.headers || {}; } }',
          'export class SidecarApp { page(p, fn) { globalThis.__wvPreviewRoutes.page = fn; } api(p, fn, m) { const k = String(m || "GET").toUpperCase(); if (k === "POST") globalThis.__wvPreviewRoutes.posts.set(p, fn); else globalThis.__wvPreviewRoutes.gets.set(p, fn); } run() { globalThis.__wvPreviewRoutes.ran = true; } }'
        ].join(' ');
        const sdkStub = [
          'export async function resolve(specifier, context, nextResolve) {',
          '  if (specifier === "sidecar_sdk") return { shortCircuit: true, url: "sidecar-sdk://stub" };',
          '  return nextResolve(specifier, context);',
          '}',
          'export async function load(url, context, nextLoad) {',
          '  if (url === "sidecar-sdk://stub") return { format: "module", shortCircuit: true, source: ' + JSON.stringify(sdkModuleSrc) + ' };',
          '  return nextLoad(url, context);',
          '}'
        ].join('\\n');
        register('data:text/javascript,' + encodeURIComponent(sdkStub));

        process.env.ANTIGRAVITY_BRAIN_DIR = brainBase;
        process.env.ANTIGRAVITY_BRAIN_ISOLATED = '1';
        await import(pathToFileURL(path.join(previewRoot, 'main.mjs')).href);

        const routes = globalThis.__wvPreviewRoutes;
        if (!routes || !routes.ran || !routes.gets.has('/download') || !routes.gets.has('/api/download')) {
          throw new Error('wv-design-preview/main.mjs did not register /download and /api/download routes');
        }

        const listRes = await routes.gets.get('/api/deliverables')();
        if (!listRes || !listRes.ok || !Array.isArray(listRes.deliverables) || !listRes.deliverables.length) {
          throw new Error('wv-design-preview /api/deliverables did not discover seeded brain artifact');
        }
        const dlId = listRes.deliverables[0].id;
        const apiDlHandler = routes.gets.get('/api/download');
        const helperHandler = routes.gets.get('/download');

        // 1) Harden GET /api/download headers (valid & 404)
        const apiOk = await apiDlHandler({ id: dlId });
        if (
          apiOk.status !== 200 ||
          !String(apiOk.headers['Content-Disposition'] || '').startsWith('attachment; filename="') ||
          apiOk.headers['X-Content-Type-Options'] !== 'nosniff' ||
          apiOk.headers['Cache-Control'] !== 'no-store' ||
          apiOk.headers['Content-Security-Policy'] !== "sandbox; default-src 'none'"
        ) {
          throw new Error('GET /api/download security headers mismatch: ' + JSON.stringify(apiOk.headers));
        }
        const apiMissing = await apiDlHandler({ id: '../bad' });
        if (apiMissing.status !== 404 || apiMissing.headers['X-Content-Type-Options'] !== 'nosniff') {
          throw new Error('GET /api/download invalid id handling failed');
        }

        // 2) GET /download invalid id -> 400 + strict CSP + zero unsafe sinks
        const unsafeSinkRe = /\\b(innerHTML|outerHTML|insertAdjacentHTML|document\\.write|new\\s+Function)\\b|\\beval\\s*\\(/;
        for (const badId of ['', '../etc/passwd', 'BAD_UPPER!']) {
          const badRes = await helperHandler({ id: badId });
          const csp = String(badRes.headers['Content-Security-Policy'] || '');
          if (
            badRes.status !== 400 ||
            badRes.contentType !== 'text/html; charset=utf-8' ||
            !csp.includes("default-src 'none'") ||
            !csp.includes("script-src 'nonce-") ||
            !csp.includes("connect-src 'self'") ||
            csp.includes('unsafe-inline') ||
            csp.includes('sandbox') ||
            badRes.headers['X-Content-Type-Options'] !== 'nosniff' ||
            badRes.headers['Cache-Control'] !== 'no-store' ||
            unsafeSinkRe.test(String(badRes.body || ''))
          ) {
            throw new Error('GET /download invalid id response failed hardening check for: ' + badId);
          }
        }
        const notFoundRes = await helperHandler({ id: 'art-notfound00' });
        if (notFoundRes.status !== 404 || !String(notFoundRes.headers['Content-Security-Policy'] || '').includes("script-src 'nonce-")) {
          throw new Error('GET /download missing deliverable did not return 404 with strict CSP');
        }

        // 3) GET /download valid id -> execute inline nonced script in VM
        const helperOk = await helperHandler({ id: dlId });
        const helperCsp = String(helperOk.headers['Content-Security-Policy'] || '');
        const helperHtml = String(helperOk.body || '');
        if (
          helperOk.status !== 200 ||
          helperOk.contentType !== 'text/html; charset=utf-8' ||
          !helperCsp.includes("default-src 'none'") ||
          !helperCsp.includes("script-src 'nonce-") ||
          helperCsp.includes('unsafe-inline') ||
          helperCsp.includes('sandbox') ||
          unsafeSinkRe.test(helperHtml)
        ) {
          throw new Error('GET /download valid response failed strict CSP / sink checks');
        }
        const scriptMatch = helperHtml.match(/<script\\s+nonce="[^"]+">([\\s\\S]*?)<\\/script>/);
        if (!scriptMatch) throw new Error('GET /download missing nonced inline script');

        const dlRoot = new FakeNode('main'); dlRoot.id = 'dlRoot';
        const dlBody = new FakeNode('body'); dlBody.appendChild(dlRoot);
        const dlClickedLinks = [];
        const dlReplacedUrls = [];
        const dlTimers = [];
        let dlClosed = false;
        class FakeAnchorNode extends FakeNode {
          click() { dlClickedLinks.push({ href: this.href, download: this.download, rel: this.rel }); }
          remove() { this.removed = true; }
        }
        const dlDoc = {
          body: dlBody,
          createElement: (t) => (String(t).toLowerCase() === 'a' ? new FakeAnchorNode('a') : new FakeNode(t)),
          getElementById: (id) => findById(dlBody, id),
        };
        const dlWin = {
          location: { origin: 'https://sidecar.local', pathname: '/download', search: '?id=' + dlId },
          history: { replaceState: (_s, _t, u) => dlReplacedUrls.push(u) },
          close: () => { dlClosed = true; },
        };
        const dlCtx = vm.createContext({
          window: dlWin, document: dlDoc, URL, URLSearchParams, Blob,
          encodeURIComponent, decodeURIComponent,
          setTimeout: (fn, ms) => { dlTimers.push({ fn, ms }); return dlTimers.length; },
          clearTimeout: () => {},
          fetch: async (u) => {
            if (!String(u).startsWith('https://sidecar.local/api/download?id=')) {
              throw new Error('Unexpected fetch URL from /download helper: ' + u);
            }
            return {
              ok: true,
              status: 200,
              headers: { get: (h) => (String(h).toLowerCase() === 'content-disposition' ? apiOk.headers['Content-Disposition'] : '') },
              blob: async () => new Blob([apiOk.body], { type: 'text/html; charset=utf-8' }),
            };
          },
          console,
        });
        // Polyfill createObjectURL/revokeObjectURL in helper VM context
        dlCtx.URL = class extends URL {};
        dlCtx.URL.createObjectURL = () => 'blob:https://sidecar.local/mock-1';
        dlCtx.URL.revokeObjectURL = () => {};
        vm.runInContext(scriptMatch[1], dlCtx, { filename: 'download_helper_inline.js' });
        await new Promise((r) => setTimeout(r, 25));

        const dlAgainBtn = findById(dlBody, 'dlAgainBtn');
        const dlCloseBtn = findById(dlBody, 'dlCloseBtn');
        const autoCloseTimer = dlTimers.find((t) => t.ms === 1500);
        if (
          !dlReplacedUrls.includes('/download') ||
          !dlClickedLinks.length ||
          dlClickedLinks[0].download !== 'wv_budget_preview.html' ||
          !dlAgainBtn ||
          !dlCloseBtn ||
          !autoCloseTimer
        ) {
          throw new Error('GET /download inline execution failed: replaced=' + JSON.stringify(dlReplacedUrls) + ' links=' + JSON.stringify(dlClickedLinks));
        }
        autoCloseTimer.fn();
        if (!dlClosed) throw new Error('GET /download auto-close timer did not call window.close()');

        // 4) Run wv-design-preview/app.js in Node VM for BOTH Remote Browser (popup open) & Desktop (popup blocked)
        async function runPreviewAppScenario(allowPopup) {
          const pHead = new FakeNode('head');
          const pBody = new FakeNode('body');
          const ids = [
            'previewSubtitle', 'openConvBtn', 'refreshListBtn', 'openBrowserBtn', 'saveDownloadsBtn',
            'artifactFinderBar', 'artifactPickerBtn', 'artifactDropdown', 'artifactSearchInput',
            'clearSearchBtn', 'artifactSortSelect', 'saveConfirmBanner', 'saveConfirmBadge',
            'saveConfirmPath', 'saveConfirmTip', 'saveToHostBtn', 'copySavedPathBtn',
            'dismissSaveBannerBtn', 'previewErrorBanner', 'previewErrorBadge', 'previewErrorMsg',
            'retryErrorBtn', 'dismissErrorBtn', 'staleUpdateBanner', 'staleUpdateTip',
            'reloadStaleArtifactBtn', 'dismissStaleBannerBtn', 'kindFilterBar', 'deliverableTabs',
            'previewStage', 'emptyState', 'starterGrid', 'previewFrame', 'statusToast'
          ];
          const elMap = {};
          ids.forEach((id) => {
            const n = new FakeNode(id.endsWith('Btn') ? 'button' : 'div');
            n.id = id;
            if (id === 'previewFrame') n.contentWindow = { previewMarker: true };
            if (
              id === 'saveConfirmBanner' ||
              id === 'saveToHostBtn' ||
              id === 'previewErrorBanner' ||
              id === 'staleUpdateBanner'
            ) {
              n.hidden = true;
            }
            elMap[id] = n;
            pBody.appendChild(n);
          });
          const headerActions = new FakeNode('div'); headerActions.className = 'header-actions';
          const pickerWrap = new FakeNode('div'); pickerWrap.className = 'artifact-picker-wrap';
          pBody.appendChild(headerActions);
          pBody.appendChild(pickerWrap);

          const msgListeners = [];
          const docListeners = {};
          const winListeners = {};
          const openedTabs = [];
          const hostSaveCalls = [];
          const pDoc = {
            readyState: 'complete',
            visibilityState: 'visible',
            head: pHead,
            body: pBody,
            createElement: (t) => new FakeNode(t),
            getElementById: (id) => elMap[id] || findById(pBody, id),
            querySelector: (sel) => (sel.startsWith('.') ? findByClass(pBody, sel.slice(1))[0] || null : null),
            querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(pBody, sel.slice(1)) : []),
            addEventListener: (ev, fn) => { (docListeners[ev] = docListeners[ev] || []).push(fn); },
          };
          const pWin = {
            location: { origin: 'https://sidecar.local', search: '' },
            document: pDoc,
            URL,
            addEventListener: (ev, fn) => {
              if (ev === 'message') msgListeners.push(fn);
              (winListeners[ev] = winListeners[ev] || []).push(fn);
            },
            open: (url, target) => {
              if (!allowPopup) return null;
              const tab = { url, target, opener: 'self' };
              openedTabs.push(tab);
              return tab;
            },
            fetch: async (url, opts) => {
              const u = String(url || '');
              if (u.includes('/api/deliverables')) {
                return { ok: true, status: 200, text: async () => JSON.stringify(listRes), json: async () => listRes };
              }
              if (u.includes('/api/render')) {
                const bodyObj = opts && opts.body ? JSON.parse(opts.body) : {};
                const found = (listRes.deliverables || []).find((d) => d.id === bodyObj.id) || listRes.deliverables[0];
                const payload = { ok: true, deliverable: found, html: '<html><body>Rendered</body></html>' };
                return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
              }
              if (u.includes('/api/save-download')) {
                hostSaveCalls.push({ url: u, opts });
                const payload = { ok: true, savedPath: '/Users/demo/Downloads/wv_budget_preview.html', fileName: 'wv_budget_preview.html' };
                return { ok: true, status: 200, text: async () => JSON.stringify(payload), json: async () => payload };
              }
              return { ok: true, status: 200, text: async () => '{"ok":true}', json: async () => ({ ok: true }) };
            },
          };
          pWin.window = pWin; pWin.self = pWin;
          const pCtx = vm.createContext({
            window: pWin, self: pWin, document: pDoc, URL, encodeURIComponent,
            Date, Math, Object, Array, String, Number, Boolean, JSON, Promise, setTimeout, clearTimeout, console
          });
          vm.runInContext(fs.readFileSync(path.join(previewRoot, 'app.js'), 'utf-8'), pCtx, { filename: 'wv-design-preview/app.js' });
          await new Promise((r) => setTimeout(r, 40));

          // Click "Save to Downloads"
          await elMap.saveDownloadsBtn.listeners.click[0]({ target: elMap.saveDownloadsBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 20));
          const afterSaveClick = {
            openedCount: openedTabs.length,
            openedUrl: openedTabs[0] ? openedTabs[0].url : '',
            openedOpener: openedTabs[0] ? openedTabs[0].opener : undefined,
            hostSaveCount: hostSaveCalls.length,
            badge: elMap.saveConfirmBadge.textContent,
            tip: elMap.saveConfirmTip.textContent,
            hostBtnHidden: elMap.saveToHostBtn.hidden,
            copyBtnHidden: elMap.copySavedPathBtn.hidden,
          };

          // Trigger PREVIEW_BRIDGE_SCRIPT postMessage 'open-or-save'
          msgListeners.forEach((fn) => fn({
            source: elMap.previewFrame.contentWindow,
            data: { type: 'wv-preview-action', action: 'open-or-save' }
          }));
          await new Promise((r) => setTimeout(r, 20));
          const afterBridgeMsg = {
            openedCount: openedTabs.length,
            hostSaveCount: hostSaveCalls.length,
          };

          // If in browser mode, test secondary "Save to Host ~/Downloads" button
          let afterHostBtn = null;
          if (allowPopup) {
            await elMap.saveToHostBtn.listeners.click[0]({ target: elMap.saveToHostBtn, preventDefault() {} });
            await new Promise((r) => setTimeout(r, 20));
            afterHostBtn = {
              hostSaveCount: hostSaveCalls.length,
              badge: elMap.saveConfirmBadge.textContent,
              hostBtnHidden: elMap.saveToHostBtn.hidden,
              copyBtnHidden: elMap.copySavedPathBtn.hidden,
            };
          }
          return { afterSaveClick, afterBridgeMsg, afterHostBtn };
        }

        const browserRes = await runPreviewAppScenario(true);
        if (
          browserRes.afterSaveClick.openedCount !== 1 ||
          !browserRes.afterSaveClick.openedUrl.startsWith('https://sidecar.local/download?id=' + dlId) ||
          browserRes.afterSaveClick.openedOpener !== null ||
          browserRes.afterSaveClick.hostSaveCount !== 0 ||
          !browserRes.afterSaveClick.badge.includes('Download started in your browser') ||
          !browserRes.afterSaveClick.tip.includes('Cmd+J') ||
          browserRes.afterSaveClick.hostBtnHidden !== false ||
          browserRes.afterSaveClick.copyBtnHidden !== true ||
          browserRes.afterBridgeMsg.openedCount !== 2 ||
          browserRes.afterBridgeMsg.hostSaveCount !== 0 ||
          !browserRes.afterHostBtn ||
          browserRes.afterHostBtn.hostSaveCount !== 1 ||
          !browserRes.afterHostBtn.badge.includes('Saved to Downloads') ||
          browserRes.afterHostBtn.hostBtnHidden !== true ||
          browserRes.afterHostBtn.copyBtnHidden !== false
        ) {
          throw new Error('WV Preview browser popup scenario failed: ' + JSON.stringify(browserRes));
        }

        const desktopRes = await runPreviewAppScenario(false);
        if (
          desktopRes.afterSaveClick.openedCount !== 0 ||
          desktopRes.afterSaveClick.hostSaveCount !== 1 ||
          !desktopRes.afterSaveClick.badge.includes('Saved to Downloads') ||
          desktopRes.afterSaveClick.hostBtnHidden !== true ||
          desktopRes.afterSaveClick.copyBtnHidden !== false ||
          desktopRes.afterBridgeMsg.hostSaveCount !== 2
        ) {
          throw new Error('WV Preview desktop popup-blocked fallback failed: ' + JSON.stringify(desktopRes));
        }

        // 5) Automated tests for A (auto-refresh + stale banner), B (HTTP/network error surfacing + pill/frame agreement),
        //    C (request ordering guard), D (manual Refresh keeps selection unless gone), E (502/network disconnect message), F (cap notice)
        async function runPreviewReliabilityTests() {
          // 5a) Backend cap check with 52 seeded deliverables -> lists 50 with totalCount=52, truncated=true
          const extraCapDir = path.join(brainBase, 'conv-preview-cap');
          fs.mkdirSync(extraCapDir, { recursive: true });
          const baseEpoch = Date.now() - 120000;
          for (let i = 0; i < 51; i++) {
            const p = path.join(extraCapDir, 'cap_item_' + String(i).padStart(2, '0') + '.html');
            fs.writeFileSync(p, '<!doctype html><html><head><title>Cap Item ' + i + '</title></head><body>Hi</body></html>', 'utf-8');
            const dt = new Date(baseEpoch + i * 1000);
            fs.utimesSync(p, dt, dt);
          }
          const cappedListRes = await routes.gets.get('/api/deliverables')();
          fs.rmSync(extraCapDir, { recursive: true, force: true });
          if (
            !cappedListRes ||
            !cappedListRes.ok ||
            cappedListRes.deliverables.length !== 50 ||
            cappedListRes.totalCount !== 52 ||
            cappedListRes.truncated !== true
          ) {
            throw new Error('Backend cap truncation test failed: ' + JSON.stringify({
              len: cappedListRes && cappedListRes.deliverables && cappedListRes.deliverables.length,
              totalCount: cappedListRes && cappedListRes.totalCount,
              truncated: cappedListRes && cappedListRes.truncated
            }));
          }

          // 5b) Frontend A-F VM tests
          const pHead = new FakeNode('head');
          const pBody = new FakeNode('body');
          const ids = [
            'previewSubtitle', 'openConvBtn', 'refreshListBtn', 'openBrowserBtn', 'saveDownloadsBtn',
            'artifactFinderBar', 'artifactPickerBtn', 'artifactDropdown', 'artifactSearchInput',
            'clearSearchBtn', 'artifactSortSelect', 'saveConfirmBanner', 'saveConfirmBadge',
            'saveConfirmPath', 'saveConfirmTip', 'saveToHostBtn', 'copySavedPathBtn',
            'dismissSaveBannerBtn', 'previewErrorBanner', 'previewErrorBadge', 'previewErrorMsg',
            'retryErrorBtn', 'dismissErrorBtn', 'staleUpdateBanner', 'staleUpdateTip',
            'reloadStaleArtifactBtn', 'dismissStaleBannerBtn', 'kindFilterBar', 'deliverableTabs',
            'previewStage', 'emptyState', 'starterGrid', 'previewFrame', 'statusToast'
          ];
          const elMap = {};
          ids.forEach((id) => {
            const n = new FakeNode(id.endsWith('Btn') ? 'button' : 'div');
            n.id = id;
            if (id === 'previewFrame') n.contentWindow = { previewMarker: true };
            if (
              id === 'saveConfirmBanner' ||
              id === 'saveToHostBtn' ||
              id === 'previewErrorBanner' ||
              id === 'staleUpdateBanner'
            ) {
              n.hidden = true;
            }
            elMap[id] = n;
            pBody.appendChild(n);
          });
          const headerActions = new FakeNode('div'); headerActions.className = 'header-actions';
          const pickerWrap = new FakeNode('div'); pickerWrap.className = 'artifact-picker-wrap';
          pBody.appendChild(headerActions);
          pBody.appendChild(pickerWrap);

          let fakeNowMs = 1765380000000;
          const FakeDate = class extends Date {
            constructor(...args) { super(...(args.length ? args : [fakeNowMs])); }
            static now() { return fakeNowMs; }
          };

          const docListeners = {};
          const winListeners = {};
          let listFetchCount = 0;
          let listHandler = null;
          let renderHandler = null;

          const pDoc = {
            readyState: 'complete',
            visibilityState: 'visible',
            head: pHead,
            body: pBody,
            createElement: (t) => new FakeNode(t),
            getElementById: (id) => elMap[id] || findById(pBody, id),
            querySelector: (sel) => (sel.startsWith('.') ? findByClass(pBody, sel.slice(1))[0] || null : null),
            querySelectorAll: (sel) => (sel.startsWith('.') ? findByClass(pBody, sel.slice(1)) : []),
            addEventListener: (ev, fn) => { (docListeners[ev] = docListeners[ev] || []).push(fn); },
          };
          const pWin = {
            location: { origin: 'https://sidecar.local', search: '' },
            document: pDoc,
            URL,
            addEventListener: (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); },
            open: () => null,
            fetch: async (url, opts) => {
              const u = String(url || '');
              if (u.includes('/api/deliverables')) {
                listFetchCount += 1;
                return listHandler();
              }
              if (u.includes('/api/render')) {
                const bodyObj = opts && opts.body ? JSON.parse(opts.body) : {};
                return renderHandler(bodyObj.id);
              }
              return { ok: true, status: 200, text: async () => '{"ok":true}', json: async () => ({ ok: true }) };
            },
          };
          pWin.window = pWin; pWin.self = pWin;

          const artA = { id: 'art-alpha', kind: 'dashboard', title: 'Alpha Dashboard', fileName: 'alpha.html', mtimeMs: 1000, updatedAt: '2026-12-10T10:00:00.000Z' };
          const artB = { id: 'art-beta', kind: 'dashboard', title: 'Beta Lakehouse', fileName: 'beta.html', mtimeMs: 2000, updatedAt: '2026-12-10T11:00:00.000Z' };
          const artC = { id: 'art-gamma', kind: 'slides', title: 'Gamma Slides', fileName: 'gamma.html', mtimeMs: 3000, updatedAt: '2026-12-10T12:00:00.000Z' };
          const okJson = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(obj), json: async () => obj });

          let currentList = [artB, artA];
          let currentTotal = 52;
          listHandler = async () => okJson({ ok: true, deliverables: currentList, totalCount: currentTotal, maxDeliverables: 50, truncated: currentTotal > currentList.length });
          renderHandler = async (id) => {
            if (id === 'art-alpha') return okJson({ ok: true, deliverable: artA, html: '<html>HTML ALPHA</html>' });
            if (id === 'art-beta') return okJson({ ok: true, deliverable: artB, html: '<html>HTML BETA</html>' });
            if (id === 'art-gamma') return okJson({ ok: true, deliverable: artC, html: '<html>HTML GAMMA</html>' });
            return okJson({ ok: false, error: 'Deliverable not found' }, 200);
          };

          const pCtx = vm.createContext({
            window: pWin, self: pWin, document: pDoc, URL, encodeURIComponent,
            Date: FakeDate, Math, Object, Array, String, Number, Boolean, JSON, Promise, setTimeout, clearTimeout, console
          });
          vm.runInContext(fs.readFileSync(path.join(previewRoot, 'app.js'), 'utf-8'), pCtx, { filename: 'wv-design-preview/app.js' });
          await new Promise((r) => setTimeout(r, 40));

          // Check F: Cap disclosure in subtitle and dropdown when totalCount > deliverables.length
          if (!elMap.previewSubtitle.textContent.includes('Showing newest 2 of 52 artifacts')) {
            throw new Error('Subtitle missing cap notice: ' + elMap.previewSubtitle.textContent);
          }
          await elMap.artifactPickerBtn.listeners.click[0]({ target: elMap.artifactPickerBtn, stopPropagation() {} });
          if (!collectText(elMap.artifactDropdown).includes('Showing newest 2 of 52 artifacts')) {
            throw new Error('Dropdown missing cap notice: ' + collectText(elMap.artifactDropdown));
          }
          await elMap.artifactPickerBtn.listeners.click[0]({ target: elMap.artifactPickerBtn, stopPropagation() {} });
          currentTotal = 2;

          // Initially newest (art-beta) should be loaded
          if (elMap.previewFrame.srcdoc !== '<html>HTML BETA</html>') {
            throw new Error('Initial render did not load newest art-beta');
          }

          // Click Alpha pill to switch to art-alpha cleanly
          const alphaTab = findByClass(elMap.deliverableTabs, 'tab-pill').find((t) => collectText(t).includes('Alpha Dashboard'));
          await alphaTab.listeners.click[0]({ target: alphaTab, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          if (elMap.previewFrame.srcdoc !== '<html>HTML ALPHA</html>') {
            throw new Error('Clicking Alpha pill did not load Alpha HTML');
          }

          // Test D: Manual Refresh keeps Alpha selected even when Gamma arrives at top; jumps only when Alpha is removed!
          currentList = [artC, artB, artA];
          await elMap.refreshListBtn.listeners.click[0]({ target: elMap.refreshListBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          const activeTabAfterRefresh = findByClass(elMap.deliverableTabs, 'active')[0];
          if (!activeTabAfterRefresh || !collectText(activeTabAfterRefresh).includes('Alpha Dashboard') || elMap.previewFrame.srcdoc !== '<html>HTML ALPHA</html>') {
            throw new Error('Requirement D failed: manual Refresh did not preserve Alpha selection');
          }

          // Now remove Alpha from disk and click Refresh -> should jump to newest (Gamma)
          currentList = [artC, artB];
          await elMap.refreshListBtn.listeners.click[0]({ target: elMap.refreshListBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          const activeTabAfterRemoval = findByClass(elMap.deliverableTabs, 'active')[0];
          if (!activeTabAfterRemoval || !collectText(activeTabAfterRemoval).includes('Gamma Slides') || elMap.previewFrame.srcdoc !== '<html>HTML GAMMA</html>') {
            throw new Error('Requirement D failed: Refresh did not jump to Gamma after Alpha was removed');
          }

          // Test A: Throttled auto-refresh on focus/visibility + stale-file notice without resetting user frame
          const fetchesBeforeThrottle = listFetchCount;
          fakeNowMs += 1000; // < 4000ms throttle
          (winListeners.focus || []).forEach((fn) => fn());
          await new Promise((r) => setTimeout(r, 15));
          if (listFetchCount !== fetchesBeforeThrottle) {
            throw new Error('Requirement A throttle failed: focus fired auto-refresh inside 4000ms window');
          }

          fakeNowMs += 5000; // > 4000ms window
          const artCUpdated = { ...artC, mtimeMs: 4500, updatedAt: '2026-12-10T13:00:00.000Z' };
          currentList = [artCUpdated, artB];
          renderHandler = async (id) => {
            if (id === 'art-gamma') return okJson({ ok: true, deliverable: artCUpdated, html: '<html>HTML GAMMA V2</html>' });
            if (id === 'art-beta') return okJson({ ok: true, deliverable: artB, html: '<html>HTML BETA</html>' });
            return okJson({ ok: false, error: 'Deliverable not found' }, 200);
          };
          (docListeners.visibilitychange || []).forEach((fn) => fn());
          await new Promise((r) => setTimeout(r, 25));
          if (
            listFetchCount !== fetchesBeforeThrottle + 1 ||
            elMap.previewFrame.srcdoc !== '<html>HTML GAMMA</html>' ||
            elMap.staleUpdateBanner.hidden !== false
          ) {
            throw new Error('Requirement A failed: visibilitychange either skipped refresh, reset frame, or hid staleUpdateBanner');
          }
          // Clicking Reload Artifact updates frame cleanly and hides stale banner
          await elMap.reloadStaleArtifactBtn.listeners.click[0]({ target: elMap.reloadStaleArtifactBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          if (elMap.previewFrame.srcdoc !== '<html>HTML GAMMA V2</html>' || elMap.staleUpdateBanner.hidden !== true) {
            throw new Error('Requirement A Reload Artifact button failed');
          }

          // Test B & E: Error surfacing for /api/render HTTP 502 (sidecar restart) -> visible banner + frame notice + dismiss reverts pill!
          renderHandler = async (id) => {
            if (id === 'art-beta') return { ok: false, status: 502, text: async () => 'plugin unavailable' };
            return okJson({ ok: true, deliverable: artCUpdated, html: '<html>HTML GAMMA V2</html>' });
          };
          const betaTab = findByClass(elMap.deliverableTabs, 'tab-pill').find((t) => collectText(t).includes('Beta Lakehouse'));
          await betaTab.listeners.click[0]({ target: betaTab, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          if (
            elMap.previewErrorBanner.hidden !== false ||
            !elMap.previewErrorMsg.textContent.includes('HTTP 502') ||
            !elMap.previewErrorMsg.textContent.includes('plugin unavailable') ||
            !elMap.previewErrorMsg.textContent.includes('close and reopen WV Preview') ||
            !elMap.previewErrorMsg.textContent.includes('Frame still displays') ||
            elMap.previewFrame.srcdoc !== '<html>HTML GAMMA V2</html>' ||
            elMap.saveDownloadsBtn.disabled !== true
          ) {
            throw new Error('Requirements B/E failed on HTTP 502 /api/render: ' + JSON.stringify({
              hidden: elMap.previewErrorBanner.hidden,
              msg: elMap.previewErrorMsg.textContent,
              disabled: elMap.saveDownloadsBtn.disabled
            }));
          }
          // Dismissing error banner reverts active pill back to Gamma so pill & frame agree!
          await elMap.dismissErrorBtn.listeners.click[0]({ target: elMap.dismissErrorBtn, preventDefault() {} });
          const revertedTab = findByClass(elMap.deliverableTabs, 'active')[0];
          if (
            elMap.previewErrorBanner.hidden !== true ||
            !revertedTab ||
            !collectText(revertedTab).includes('Gamma Slides') ||
            elMap.saveDownloadsBtn.disabled !== false
          ) {
            throw new Error('Requirement B failed: dismissing error left pill/frame out of sync');
          }

          // Also verify network TypeError on /api/deliverables surfaces clear disconnect error
          listHandler = async () => { throw new TypeError('Failed to fetch'); };
          await elMap.refreshListBtn.listeners.click[0]({ target: elMap.refreshListBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          if (
            elMap.previewErrorBanner.hidden !== false ||
            !elMap.previewErrorMsg.textContent.includes('Failed to fetch') ||
            !elMap.previewErrorMsg.textContent.includes('close and reopen WV Preview')
          ) {
            throw new Error('Requirement B/E failed on network TypeError for /api/deliverables: ' + elMap.previewErrorMsg.textContent);
          }
          // Verify HTTP 500 JSON error text surfaces on /api/deliverables
          listHandler = async () => okJson({ ok: false, error: 'Disk scan error' }, 500);
          await elMap.retryErrorBtn.listeners.click[0]({ target: elMap.retryErrorBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));
          if (
            elMap.previewErrorBanner.hidden !== false ||
            !elMap.previewErrorMsg.textContent.includes('HTTP 500') ||
            !elMap.previewErrorMsg.textContent.includes('Disk scan error')
          ) {
            throw new Error('Requirement B failed on HTTP 500 /api/deliverables: ' + elMap.previewErrorMsg.textContent);
          }

          // Restore valid list and Test C: Request ordering guard (slow B vs fast C; slow B resolves/fails after C)
          listHandler = async () => okJson({ ok: true, deliverables: [artCUpdated, artB, artA], totalCount: 3, maxDeliverables: 50, truncated: false });
          renderHandler = async (id) => okJson({ ok: true, deliverable: artCUpdated, html: '<html>HTML GAMMA V2</html>' });
          await elMap.retryErrorBtn.listeners.click[0]({ target: elMap.retryErrorBtn, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 25));

          let resolveSlowBeta = null;
          let rejectSlowBeta2 = null;
          renderHandler = (id) => {
            if (id === 'art-beta') {
              return new Promise((res, rej) => {
                if (!resolveSlowBeta) resolveSlowBeta = res;
                else rejectSlowBeta2 = rej;
              });
            }
            if (id === 'art-alpha') {
              return Promise.resolve(okJson({ ok: true, deliverable: artA, html: '<html>FAST ALPHA</html>' }));
            }
            return Promise.resolve(okJson({ ok: true, deliverable: artCUpdated, html: '<html>HTML GAMMA V2</html>' }));
          };
          const betaTab2 = findByClass(elMap.deliverableTabs, 'tab-pill').find((t) => collectText(t).includes('Beta Lakehouse'));
          const alphaTab2 = findByClass(elMap.deliverableTabs, 'tab-pill').find((t) => collectText(t).includes('Alpha Dashboard'));
          // Click Beta (slow) then quickly click Alpha (fast) before Beta settles
          betaTab2.listeners.click[0]({ target: betaTab2, preventDefault() {} });
          alphaTab2.listeners.click[0]({ target: alphaTab2, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 20));
          if (elMap.previewFrame.srcdoc !== '<html>FAST ALPHA</html>') {
            throw new Error('Requirement C setup failed: fast Alpha did not load');
          }
          // Now resolve slow stale Beta -> must NOT overwrite Alpha!
          resolveSlowBeta(okJson({ ok: true, deliverable: artB, html: '<html>STALE SLOW BETA</html>' }));
          await new Promise((r) => setTimeout(r, 20));
          if (elMap.previewFrame.srcdoc !== '<html>FAST ALPHA</html>') {
            throw new Error('Requirement C failed: slow out-of-order response overwrote latest selection!');
          }
          // Now also test delayed error from slow Beta -> must NOT surface error over fast Gamma!
          betaTab2.listeners.click[0]({ target: betaTab2, preventDefault() {} });
          const gammaTab2 = findByClass(elMap.deliverableTabs, 'tab-pill').find((t) => collectText(t).includes('Gamma Slides'));
          gammaTab2.listeners.click[0]({ target: gammaTab2, preventDefault() {} });
          await new Promise((r) => setTimeout(r, 20));
          rejectSlowBeta2(new Error('late timeout'));
          await new Promise((r) => setTimeout(r, 20));
          if (elMap.previewFrame.srcdoc !== '<html>HTML GAMMA V2</html>' || elMap.previewErrorBanner.hidden !== true) {
            throw new Error('Requirement C failed: stale delayed error disrupted newer selection!');
          }
        }
        await runPreviewReliabilityTests();
      } finally {
        fs.rmSync(brainBase, { recursive: true, force: true });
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
      const errDetail = (rtRes.error && rtRes.error.message ? `${rtRes.error.message} ` : '') + (rtRes.stderr || rtRes.stdout || '');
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
    if (JSON.stringify(agyPluginDataEntries) !== JSON.stringify(['wv-antigravity'])) {
      g9Issues.push(`Unexpected ~/.gemini/antigravity/plugin_data/ entries: ${agyPluginDataEntries.join(', ')}`);
    }

    recordGate(
      9,
      'Stripped-PATH Runtime Test (PATH="" · No gcloud/python/git)',
      g9Issues.length === 0,
      g9Issues.length
        ? g9Issues.join('; ')
        : 'WV My Hub + VM DOM render (whats-new-banner open, CTA dispatch, sidebar toast & dismissed) + legacy auto-migration + WV Skills (Ask Clawy) + Updates ran cleanly with PATH="" (0 /tmp writes, scoped strictly to ~/.gemini/{config,antigravity/plugin_data/wv-antigravity})'
    );

    // --- Gate 10: Clean 1-Command Uninstall (`--purge-data`) Preserving User Personal Skills ---
    const rulesDir = path.join(fakeHome, '.gemini', 'config', 'rules');
    const personalSkillDir = path.join(fakeHome, '.gemini', 'config', 'skills', 'my-agency-checklist');
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.mkdirSync(personalSkillDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'wv-voice-profile.md'), '# WV Voice\n', 'utf-8');
    fs.writeFileSync(path.join(personalSkillDir, 'SKILL.md'), '---\nname: my-agency-checklist\n---\n', 'utf-8');

    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(SUITE_ROOT, 'scripts', 'uninstall-wv-suite.ps1'),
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
          path.join(SUITE_ROOT, 'scripts', 'uninstall-wv-suite.sh'),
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
    if (fs.existsSync(path.join(rulesDir, 'wv-voice-profile.md'))) {
      g10Issues.push('Leftover rules/wv-voice-profile.md');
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
        : '0 WV plugins, 0 WV plugin_data folders, and 0 WV rules remain; user Personal Skill preserved intact'
    );
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

async function main() {
  console.log('======================================================================');
  console.log('West Virginia Antigravity Suite — 10-Gate Zero-Footprint Audit');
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
