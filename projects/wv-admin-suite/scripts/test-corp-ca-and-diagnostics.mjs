#!/usr/bin/env node
/**
 * Unit, Local HTTP CONNECT Proxy & FakeNode DOM Tests for WV Admin Center v1.7.4:
 *  - Corporate Root CA trust loader (NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, CURL_CA_BUNDLE, .corp-ca.pem, C:\ProgramData\Google\corp-ca.pem; symlink & oversize guards)
 *  - HTTPS_PROXY / NO_PROXY resolution & CONNECT tunnel + TLS >= 1.2 upgrade path
 *  - Windows gcloud.cmd path resolution (%USERPROFILE%\g\google-cloud-sdk\bin & %LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin) with shell: false
 *  - Non-silent auth / TLS / IAM diagnostics (roles/viewer + roles/serviceusage.serviceUsageConsumer + discoveryengine.viewer note + Cloud Run + IAP note)
 *  - Server-side User Caps Firestore parser (month filter, integerValue/doubleValue, monitor/enforce mode, >15m stale)
 *  - FakeNode DOM audit across all 7 tabs confirming zero OAuth sign-in UI & zero Zero-PII / orbit-* strings
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const SUITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR_DIR = path.join(SUITE_ROOT, 'plugins', 'wv-admin-center', 'sidecars', 'wv-admin-center');

import {
  classifySourceStatus,
  fetchLiveProjectDashboards,
  formatBillingMonthTz,
  getCorpCaCandidatePaths,
  httpsJsonRequest,
  isNoProxyBypassed,
  isTlsCertErrorMessage,
  loadCorpCaRoots,
  parseRatev2PooledQuota,
  parseUserCapsDocuments,
  parseUserCapsStatusDoc,
  resolveAdminAccessToken,
  resolveProxyForUrl,
  resolveWindowsGcloudInvocation,
} from '../plugins/wv-admin-center/sidecars/wv-admin-center/gcp_live_dashboards.mjs';

function runCorpCaTests() {
  const candidates = getCorpCaCandidatePaths();
  assert.ok(candidates.some((p) => p.endsWith(path.join('.gemini', 'config', '.corp-ca.pem'))), 'Missing ~/.gemini/config/.corp-ca.pem candidate');
  assert.ok(candidates.some((p) => p === 'C:\\ProgramData\\Google\\corp-ca.pem' || p.endsWith('corp-ca.pem')), 'Missing C:\\ProgramData\\Google\\corp-ca.pem candidate');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-admin-ca-test-'));
  try {
    const validPem = path.join(tmpRoot, 'corp-root.pem');
    const symPem = path.join(tmpRoot, 'sym-root.pem');
    const bigPem = path.join(tmpRoot, 'oversized.pem');
    const badPem = path.join(tmpRoot, 'not-a-cert.pem');

    fs.writeFileSync(validPem, '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END CERTIFICATE-----\n', 'utf-8');
    fs.symlinkSync(validPem, symPem);
    fs.writeFileSync(bigPem, '-----BEGIN CERTIFICATE-----\n' + 'A'.repeat(600 * 1024) + '\n-----END CERTIFICATE-----\n', 'utf-8');
    fs.writeFileSync(badPem, 'just plain text, not a cert', 'utf-8');

    const res = loadCorpCaRoots([validPem, symPem, bigPem, badPem]);
    assert.equal(res.loadedFiles.length, 1);
    assert.equal(res.loadedFiles[0].path, validPem);
    assert.equal(res.extraCertCount, 1);
    assert.ok(Array.isArray(res.ca) && res.ca.length >= 2, 'Should merge custom cert with tls.rootCertificates');
    assert.equal(res.rejectedFiles.length, 3, 'Should reject symlink, oversized, and non-cert files');
    assert.ok(res.rejectedFiles.some((r) => r.reason.includes('symlink')));
    assert.ok(res.rejectedFiles.some((r) => r.reason.includes('exceeds cap')));
    assert.ok(res.rejectedFiles.some((r) => r.reason.includes('no PEM')));

    const emptyRes = loadCorpCaRoots([]);
    assert.equal(emptyRes.ca, undefined);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  assert.equal(isTlsCertErrorMessage('Error: UNABLE_TO_VERIFY_LEAF_SIGNATURE'), true);
  assert.equal(isTlsCertErrorMessage('unable to get local issuer certificate'), true);
  assert.equal(isTlsCertErrorMessage('HTTP 403 Permission Denied'), false);
}

async function runProxyTests() {
  assert.equal(isNoProxyBypassed('discoveryengine.googleapis.com', '.googleapis.com,localhost'), true);
  assert.equal(isNoProxyBypassed('cloudbilling.googleapis.com', '127.0.0.1,internal.wv.gov'), false);
  assert.equal(isNoProxyBypassed('metadata.google.internal', '*'), true);

  const p1 = resolveProxyForUrl('https://discoveryengine.googleapis.com/v1/test', {
    HTTPS_PROXY: 'http://proxy-user:proxy-pass@proxy.corp.local:8443',
    NO_PROXY: 'localhost,127.0.0.1',
  });
  assert.ok(p1);
  assert.equal(p1.protocol, 'http:');
  assert.equal(p1.hostname, 'proxy.corp.local');
  assert.equal(p1.port, 8443);
  assert.ok(p1.authHeader.startsWith('Basic '));

  const pBypass = resolveProxyForUrl('https://discoveryengine.googleapis.com/v1/test', {
    HTTPS_PROXY: 'http://proxy.corp.local:8080',
    NO_PROXY: 'googleapis.com',
  });
  assert.equal(pBypass, null);

  // Live ephemeral HTTP proxy server verifying real CONNECT tunnel attempt + Proxy-Authorization header + TLS upgrade gate
  let observedConnect = '';
  let observedProxyAuth = '';
  const proxyServer = http.createServer((_req, res) => {
    res.writeHead(405);
    res.end();
  });
  proxyServer.on('connect', (req, clientSocket) => {
    observedConnect = String(req.url || '');
    observedProxyAuth = String(req.headers['proxy-authorization'] || '');
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    // Close shortly after ClientHello arrives rather than impersonating TLS so tls.connect fails cleanly inside tunnel verification
    clientSocket.once('data', () => clientSocket.destroy());
    setTimeout(() => { try { clientSocket.destroy(); } catch {} }, 40);
  });

  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const proxyPort = proxyServer.address().port;
  try {
    await assert.rejects(
      () => httpsJsonRequest('https://discoveryengine.googleapis.com/v1/projects/wv-test', {
        timeoutMs: 3000,
        env: { HTTPS_PROXY: `http://admin:token@127.0.0.1:${proxyPort}`, NO_PROXY: '' },
      }),
      /socket|TLS|ECONNRESET|closed|disconnected/i
    );
    assert.equal(observedConnect, 'discoveryengine.googleapis.com:443');
    assert.equal(observedProxyAuth, 'Basic ' + Buffer.from('admin:token', 'utf-8').toString('base64'));
  } finally {
    if (typeof proxyServer.closeAllConnections === 'function') proxyServer.closeAllConnections();
    await new Promise((resolve) => proxyServer.close(resolve));
  }
}

function runWindowsGcloudTests() {
  const regFile = { isFile: () => true, isSymbolicLink: () => false };
  const symFile = { isFile: () => true, isSymbolicLink: () => true };

  // 1. %USERPROFILE%\g\google-cloud-sdk\bin\gcloud.cmd
  const userProfileCmd = 'C:\\Users\\jdoe\\g\\google-cloud-sdk\\bin\\gcloud.cmd';
  const res1 = resolveWindowsGcloudInvocation(['auth', 'print-access-token'], {
    env: {
      PATH: '',
      USERPROFILE: 'C:\\Users\\jdoe',
      LOCALAPPDATA: 'C:\\Users\\jdoe\\AppData\\Local',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    },
    statFn: (p) => (p === userProfileCmd ? regFile : null),
  });
  assert.ok(res1);
  assert.equal(res1.via, 'cmd-wrapper');
  assert.equal(res1.resolvedPath, userProfileCmd);
  assert.equal(res1.cmd, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(res1.cmdArgs, ['/d', '/s', '/c', userProfileCmd, 'auth', 'print-access-token']);

  // 2. %LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd
  const localAppDataCmd = 'C:\\Users\\jdoe\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd';
  const res2 = resolveWindowsGcloudInvocation(['auth', 'print-access-token'], {
    env: {
      PATH: '',
      USERPROFILE: 'C:\\Users\\jdoe',
      LOCALAPPDATA: 'C:\\Users\\jdoe\\AppData\\Local',
    },
    statFn: (p) => (p === localAppDataCmd ? regFile : null),
  });
  assert.ok(res2);
  assert.equal(res2.via, 'cmd-wrapper');
  assert.equal(res2.resolvedPath, localAppDataCmd);

  // 3. Rejects symlinks & prefers bundled python.exe + lib\gcloud.py over gcloud.cmd when present
  const pyExe = 'C:\\Users\\jdoe\\g\\google-cloud-sdk\\platform\\bundledpython\\python.exe';
  const gcloudPy = 'C:\\Users\\jdoe\\g\\google-cloud-sdk\\lib\\gcloud.py';
  const res3 = resolveWindowsGcloudInvocation(['auth', 'print-access-token'], {
    env: { PATH: '', USERPROFILE: 'C:\\Users\\jdoe' },
    statFn: (p) => {
      if (p === userProfileCmd) return symFile;
      if (p === pyExe || p === gcloudPy) return regFile;
      return null;
    },
  });
  assert.ok(res3);
  assert.equal(res3.via, 'bundled-python');
  assert.equal(res3.cmd, pyExe);
  assert.deepEqual(res3.cmdArgs, [gcloudPy, 'auth', 'print-access-token']);
}

function runDiagnosticsAndSpendCapTests() {
  const tlsSrc = classifySourceStatus({ ok: false, error: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' });
  assert.equal(tlsSrc.statusLabel, 'TLS Cert Error');
  assert.ok(tlsSrc.error.includes('.corp-ca.pem'));
  assert.ok(tlsSrc.error.includes('C:\\ProgramData\\Google\\corp-ca.pem'));

  const suSrc = classifySourceStatus({ ok: false, error: '403 USER_PROJECT_DENIED serviceusage.services.use' });
  assert.equal(suSrc.statusLabel, 'Permission Needed');
  assert.ok(suSrc.error.includes('roles/serviceusage.serviceUsageConsumer'));

  const nowMs = Date.parse('2026-12-17T12:00:00Z');
  const statusOk = parseUserCapsStatusDoc({
    ok: true,
    status: 200,
    data: {
      fields: {
        mode: { stringValue: 'monitor' },
        monthlyCapUsd: { integerValue: '25' },
        velocityCapUsd: { doubleValue: 12.5 },
        costBasis: { stringValue: 'paygo_equivalent' },
        updatedAt: { timestampValue: '2026-12-17T11:55:00Z' },
      },
    },
  }, nowMs);
  assert.equal(statusOk.mode, 'monitor');
  assert.equal(statusOk.monthlyCapUsd, 25);
  assert.equal(statusOk.velocityCapUsd, 12.5);
  assert.equal(statusOk.stale, false);

  const statusStale = parseUserCapsStatusDoc({
    ok: true,
    status: 200,
    data: {
      fields: {
        mode: { stringValue: 'enforce' },
        monthlyCapUsd: { doubleValue: 40 },
        updatedAt: { timestampValue: '2026-12-17T10:00:00Z' },
      },
    },
  }, nowMs);
  assert.equal(statusStale.mode, 'enforce');
  assert.equal(statusStale.stale, true);

  const docs = parseUserCapsDocuments({
    ok: true,
    data: {
      documents: [
        {
          name: 'projects/p/databases/agy-spend-caps/documents/usage/2026-12_alice@wv.gov',
          fields: {
            user: { stringValue: 'alice@wv.gov' },
            month: { stringValue: '2026-12' },
            usd: { doubleValue: 14.2 },
            weeklyInQuotaUsd: { doubleValue: 8.5 },
            overageUsd: { doubleValue: 2.1 },
            thirdPartyUsd: { doubleValue: 1.5 },
            resetOffsetMonth: { stringValue: '2026-12' },
            resetOffsetMonthlyUsd: { doubleValue: 4.0 },
            wtu: { integerValue: '50' },
            state: { stringValue: 'ok' },
            capReason: { stringValue: 'weekly' },
          },
        },
        {
          name: 'projects/p/databases/agy-spend-caps/documents/usage/2026-11_alice@wv.gov',
          fields: { user: { stringValue: 'alice@wv.gov' }, month: { stringValue: '2026-11' }, usd: { doubleValue: 99.0 }, state: { stringValue: 'capped' } },
        },
      ],
    },
  }, '2026-12');
  assert.equal(docs.length, 1);
  assert.equal(docs[0].usd, 14.2);
  assert.equal(docs[0].effectiveMonthlyUsd, 10.2);
  assert.equal(docs[0].weeklyInQuotaUsd, 8.5);
  assert.equal(docs[0].thirdPartyUsd, 1.5);
  assert.equal(formatBillingMonthTz(Date.parse('2026-12-01T07:30:00Z'), 'America/Los_Angeles'), '2026-11');

  const rateNow = Date.parse('2026-12-17T20:00:00Z');
  const wst = Math.floor((rateNow - 2 * 86400 * 1000) / 1000);
  const expiredWst = Math.floor((rateNow - 9 * 86400 * 1000) / 1000);
  const pooled = parseRatev2PooledQuota([
    {
      tierId: 'enterprise_plus',
      tierLabel: 'Enterprise Plus',
      usageRes: {
        ok: true,
        data: {
          timeSeries: [
            {
              metric: { labels: { regional_location: 'us', window_size: '7d', window_start_time: String(wst), limit_name: 'weekly_pool' } },
              points: [{ value: { int64Value: '2500000' }, interval: { endTime: '2026-12-17T19:55:00Z' } }],
            },
            {
              metric: { labels: { regional_location: 'us', window_size: '7d', window_start_time: String(expiredWst), limit_name: 'weekly_pool' } },
              points: [{ value: { int64Value: '999999' }, interval: { endTime: '2026-12-09T19:55:00Z' } }],
            },
          ],
        },
      },
      limitRes: {
        ok: true,
        data: {
          timeSeries: [
            {
              metric: { labels: { regional_location: 'us', window_size: '7d', limit_name: 'weekly_pool' } },
              points: [{ value: { int64Value: '10000000' }, interval: { endTime: '2026-12-17T19:55:00Z' } }],
            },
          ],
        },
      },
    },
  ], rateNow);
  assert.equal(pooled.available, true);
  assert.equal(pooled.status, 'live');
  assert.equal(pooled.totalNetUsage, 2500000);
  assert.equal(pooled.totalLimit, 10000000);
  assert.equal(pooled.overallUtilizationPct, 25);
  assert.equal(pooled.tiers.length, 1);
  assert.equal(pooled.tiers[0].windowState, 'active');
  assert.ok(pooled.tiers[0].msUntilReset > 4 * 86400 * 1000);
  return { docs, pooled };
}

async function runTokenDiagnosticsAndDomTests(docs, pooled) {
  const savedEnv = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    GOOGLE_OAUTH_ACCESS_TOKEN: process.env.GOOGLE_OAUTH_ACCESS_TOKEN,
    CLOUDSDK_CONFIG: process.env.CLOUDSDK_CONFIG,
    GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  };
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wv-admin-empty-auth-'));
  try {
    process.env.HOME = emptyHome;
    process.env.PATH = '';
    delete process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
    delete process.env.CLOUDSDK_CONFIG;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

    const tokRes = await resolveAdminAccessToken({ forceRefresh: true });
    assert.equal(tokRes.token, null);
    assert.equal(tokRes.errorKind, 'no_auth_session');
    assert.ok(tokRes.error.includes('Cloud Run + IAP'));
    assert.ok(!/Sign in with Google/i.test(tokRes.error));

    const liveFail = await fetchLiveProjectDashboards('wv-test-proj-01', 30);
    assert.equal(liveFail.ok, false);
    assert.equal(liveFail.status, 401);
    assert.equal(liveFail.errorKind, 'no_auth_session');
    assert.ok(liveFail.authDiagnostics && typeof liveFail.authDiagnostics.gcloudError === 'string' && liveFail.authDiagnostics.gcloudError.length > 0);
  } finally {
    fs.rmSync(emptyHome, { recursive: true, force: true });
    process.env.HOME = savedEnv.HOME;
    process.env.PATH = savedEnv.PATH;
    if (savedEnv.GOOGLE_OAUTH_ACCESS_TOKEN !== undefined) process.env.GOOGLE_OAUTH_ACCESS_TOKEN = savedEnv.GOOGLE_OAUTH_ACCESS_TOKEN;
    if (savedEnv.CLOUDSDK_CONFIG !== undefined) process.env.CLOUDSDK_CONFIG = savedEnv.CLOUDSDK_CONFIG;
    if (savedEnv.GOOGLE_APPLICATION_CREDENTIALS !== undefined) process.env.GOOGLE_APPLICATION_CREDENTIALS = savedEnv.GOOGLE_APPLICATION_CREDENTIALS;
  }

  class FakeNode {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.style = { setProperty: () => {} };
      this._id = '';
      this._className = '';
      this._value = '';
      this.checked = false;
      this.disabled = false;
      this._textContent = '';
      const self = this;
      this.classList = {
        _set: new Set(),
        add(...cls) { cls.forEach((c) => c && this._set.add(c)); self._className = [...this._set].join(' '); },
        remove(...cls) { cls.forEach((c) => this._set.delete(c)); self._className = [...this._set].join(' '); },
        toggle(c, force) { const on = force === undefined ? !this._set.has(c) : Boolean(force); if (on) this._set.add(c); else this._set.delete(c); self._className = [...this._set].join(' '); return on; },
        contains(c) { return this._set.has(c); }
      };
    }
    get id() { return this._id; } set id(v) { this._id = String(v || ''); }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); this.classList._set = new Set(this._className.split(/\s+/).filter(Boolean)); }
    get value() { return this._value; } set value(v) { this._value = String(v ?? ''); }
    get textContent() { return this.children.length === 0 ? this._textContent : this._textContent + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this._textContent = String(v ?? ''); this.children = []; }
    setAttribute(k, v) { const val = String(v); this.attributes[k] = val; if (k === 'id') this.id = val; if (k === 'class') this.className = val; if (k === 'value') this.value = val; if (k === 'disabled') this.disabled = val !== 'false'; }
    getAttribute(k) { if (k === 'id') return this._id || null; if (k === 'class') return this._className || null; return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
    appendChild(c) { if (c) { c.parentNode = this; this.children.push(c); } return c; }
    focus() {} setSelectionRange() {}
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    click() { for (const fn of (this.listeners.click || [])) fn({ target: this, currentTarget: this, preventDefault() {} }); }
  }
  const findAll = (r, p, o = []) => { if (!r) return o; if (p(r)) o.push(r); for (const c of r.children || []) findAll(c, p, o); return o; };
  const findById = (r, id) => findAll(r, (n) => n.id === id)[0] || null;

  const docRoot = new FakeNode('body');
  const nav = new FakeNode('nav'); nav.className = 'tabs';
  const tabs = ['admin', 'playbooks', 'dashboards', 'security', 'tokenomics', 'permissions', 'mdm'].map((t, i) => {
    const b = new FakeNode('button'); b.className = 'tab-btn' + (i === 0 ? ' active' : ''); b.setAttribute('data-tab', t); b.textContent = t; nav.appendChild(b); return b;
  });
  const viewRoot = new FakeNode('main'); viewRoot.id = 'view-root';
  const toast = new FakeNode('div'); toast.id = 'toast';
  const drawer = new FakeNode('div'); drawer.id = 'project-drawer'; drawer.className = 'project-drawer hidden';
  const headerSub = new FakeNode('div'); headerSub.id = 'header-sub';
  const pillBtn = new FakeNode('button'); pillBtn.id = 'btn-project-pill';
  const pillLbl = new FakeNode('span'); pillLbl.id = 'project-pill-label';
  const pillDot = new FakeNode('span'); pillDot.id = 'project-dot';
  pillBtn.appendChild(pillLbl); pillBtn.appendChild(pillDot);
  [nav, drawer, viewRoot, toast, headerSub, pillBtn].forEach((n) => docRoot.appendChild(n));

  let dispatchedPrompts = [];
  let liveCallCount = 0;

  const ctx = {
    window: null,
    document: {
      readyState: 'complete',
      documentElement: new FakeNode('html'),
      body: docRoot,
      activeElement: null,
      createElement: (t) => new FakeNode(t),
      createElementNS: (_ns, t) => new FakeNode(t),
      createTextNode: (t) => { const n = new FakeNode('#text'); n._textContent = String(t ?? ''); return n; },
      getElementById: (id) => findById(docRoot, id),
      querySelectorAll: (sel) => (sel === '.tab-btn' ? tabs : []),
      addEventListener() {},
      execCommand: () => true,
    },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: {},
    setTimeout,
    clearTimeout,
    console,
    fetch: async (url) => {
      const u = String(url);
      if (u === '/api/state') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            suite: { name: 'WV Admin Center', version: '1.7.4', releaseTag: 'wv-admin-v1.7.4', watermarkId: 'PF-WV-ADMIN' },
            config: { projectId: 'wv-eval-proj-123', region: 'us-east4', recentProjects: ['wv-eval-proj-123'] },
            corpCa: { loadedFiles: [{ path: '/mock/.corp-ca.pem', certs: 1 }], rejectedFiles: [], extraCertCount: 1 },
            prefs: {},
            gcloud: { configs: [] },
            whatsNew: { id: 'wv-admin-2026-12-18-v1-7-4', badge: 'NEW', title: 'v1.7.4', body: 'Browser-Only Cloud Run + IAP Dashboards', ctaLabel: 'Deploy ->', targetTab: 'playbooks', playbookId: 'admin-deploy-dashboards' },
            snapshot: {
              projectId: 'wv-eval-proj-123',
              sampleData: false,
              funnel: { provisioned: 10, active: 5, mau: 5 },
              tokenomics: {
                pooledQuota: pooled,
                userCaps: {
                  available: true,
                  mode: 'enforce',
                  monthlyCapUsd: 25,
                  weeklyQuotaCapUsd: 10,
                  billingTimezone: 'America/Los_Angeles',
                  currentMonth: '2026-12',
                  rows: docs,
                },
              },
              dataStores: [],
              cloudRunServices: [],
            },
            tasks: [],
            announcements: { announcements: [] },
            playbooks: [{ id: 'admin-adoption-dashboard', title: 'Adoption', category: 'Analytics & FinOps', risk: 'Read-Only', roles: 'Viewer', summary: 'x', prompt: '/admin-adoption-dashboard' }],
            roleTiers: [{ id: 'strict', label: 'Strict', badge: 'Recommended', summary: 'x', roles: ['roles/viewer'], useWhen: 'always', avoidFor: 'none' }],
            auditTail: ['clean'],
          }),
        };
      }
      if (u === '/api/dashboards/live') {
        liveCallCount++;
        return {
          ok: false,
          status: 401,
          json: async () => ({
            ok: false,
            errorKind: 'tls_cert_error',
            error: 'Corporate TLS proxy certificate rejected by Node (UNABLE_TO_VERIFY_LEAF_SIGNATURE).',
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  };
  ctx.window = ctx;
  ctx.window.sidecar = {
    conversationId: null,
    agent: { startConversation: async (p) => { dispatchedPrompts.push(p); return { conversationId: 'c1' }; } },
    ui: { toggleConversation() {}, toggleAuxPane() {} },
  };
  ctx.window.location = { search: '?entrypoint=sidebar' };

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SIDECAR_DIR, 'wv_showcase_ui.js'), 'utf-8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(SIDECAR_DIR, 'mdm_settings_ui.js'), 'utf-8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(SIDECAR_DIR, 'app.js'), 'utf-8'), ctx);
  await new Promise((r) => setTimeout(r, 40));

  // Verify ZERO OAuth sign-in buttons anywhere in DOM
  assert.equal(findById(docRoot, 'auth-header-slot'), null);
  assert.equal(findById(docRoot, 'btn-google-signin'), null);
  assert.equal(findById(docRoot, 'oauth-config-drawer'), null);

  // Switch to Tokenomics -> verify ratev2 Pooled WTU card + Spend-Cap v2 weekly pool / reset offset render
  tabs[4].click();
  await new Promise((r) => setTimeout(r, 20));
  const tokPooled = findById(viewRoot, 'tokenomics-pooled-quota-panel');
  assert.ok(tokPooled, 'Tokenomics ratev2 pooled quota panel missing');
  assert.ok(tokPooled.textContent.includes('Enterprise Plus'));
  assert.ok(tokPooled.textContent.includes('25.00% pooled'));
  const capsTbl = findById(viewRoot, 'user-caps-leaderboard') || findById(viewRoot, 'per-user-token-leaderboard');
  assert.ok(capsTbl && capsTbl.textContent.includes('Weekly pool cap $10'));
  assert.ok(capsTbl && capsTbl.textContent.includes('Hist: $14.20'));

  // Switch to Dashboards -> confirm Cloud Run + IAP note & zero OAuth buttons
  tabs[2].click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(findById(viewRoot, 'btn-dash-google-signin'), null);
  assert.equal(findById(viewRoot, 'btn-oauth-settings'), null);

  // Trigger Set Up Live Telemetry prompt -> verify roles/viewer + roles/serviceusage.serviceUsageConsumer + discoveryengine.viewer note + Cloud Run + IAP
  findById(viewRoot, 'btn-setup-live-telemetry').click();
  await new Promise((r) => setTimeout(r, 20));
  const setupPrompt = dispatchedPrompts[dispatchedPrompts.length - 1] || '';
  assert.ok(setupPrompt.includes('roles/viewer'));
  assert.ok(setupPrompt.includes('roles/serviceusage.serviceUsageConsumer'));
  assert.ok(setupPrompt.includes('roles/discoveryengine.viewer'));
  assert.ok(setupPrompt.includes('Cloud Run + IAP'));
  assert.ok(!/Sign in with Google|PKCE|Zero-PII/i.test(setupPrompt));

  // Click Refresh Live -> tls_cert_error banner displays Corp CA button + Cloud Run + IAP note
  findById(viewRoot, 'btn-refresh-live').click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(liveCallCount, 1);
  const errBanner = findById(viewRoot, 'live-error-banner');
  assert.ok(errBanner);
  assert.ok(errBanner.textContent.includes('Cloud Run + IAP'));
  findById(viewRoot, 'btn-error-ca-setup').click();
  await new Promise((r) => setTimeout(r, 15));
  const caDrawer = findById(viewRoot, 'corp-ca-help-drawer');
  assert.ok(caDrawer, 'Clicking View Corp CA Paths should open Corp CA & Proxy help drawer');
  assert.ok(caDrawer.textContent.includes('HTTPS_PROXY'));

  // Sweep all 7 tabs verifying zero Zero-PII or orbit-* strings
  for (const tb of tabs) {
    tb.click();
    await new Promise((r) => setTimeout(r, 10));
    const txt = viewRoot.textContent;
    assert.ok(!/zero-pii|zero pii/i.test(txt), `Zero-PII wording leaked on tab ${tb.getAttribute('data-tab')}`);
    assert.ok(!/\borbit-|ob-admin/i.test(txt), `orbit/ob-admin brand leaked on tab ${tb.getAttribute('data-tab')}`);
  }
}

runCorpCaTests();
await runProxyTests();
runWindowsGcloudTests();
const { docs, pooled } = runDiagnosticsAndSpendCapTests();
await runTokenDiagnosticsAndDomTests(docs, pooled);
console.log('ALL WV CORP CA, HTTPS_PROXY, WINDOWS GCLOUD, SPEND CAPS & DIAGNOSTIC TESTS PASSED.');
