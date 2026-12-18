#!/usr/bin/env node
/**
 * Unit & FakeNode DOM smoke tests for WV Admin Center v1.7.0 MDM Policy Builder
 * and 7-tab Sidebar / AuxPane rendering.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const SUITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR_DIR = path.join(SUITE_ROOT, 'plugins', 'wv-admin-center', 'sidecars', 'wv-admin-center');

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.style = { setProperty: () => {} };
    this.dataset = {};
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
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : Boolean(force);
        if (on) this._set.add(c); else this._set.delete(c);
        self._className = [...this._set].join(' ');
        return on;
      },
      contains(c) { return this._set.has(c); }
    };
  }
  get id() { return this._id; }
  set id(v) { this._id = String(v || ''); }
  get className() { return this._className; }
  set className(v) {
    this._className = String(v || '');
    this.classList._set = new Set(this._className.split(/\s+/).filter(Boolean));
  }
  get value() { return this._value; }
  set value(v) { this._value = String(v ?? ''); }
  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this._textContent = String(v ?? '');
    this.children = [];
  }
  setAttribute(k, v) {
    const val = String(v);
    this.attributes[k] = val;
    if (k === 'id') this.id = val;
    if (k === 'class') this.className = val;
    if (k === 'value') this.value = val;
    if (k === 'disabled') this.disabled = val !== 'false';
  }
  getAttribute(k) {
    if (k === 'id') return this._id || null;
    if (k === 'class') return this._className || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  appendChild(c) {
    if (c) {
      c.parentNode = this;
      this.children.push(c);
    }
    return c;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  focus() {}
  select() {}
  setSelectionRange() {}
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  click() {
    for (const fn of (this.listeners.click || [])) {
      fn({ target: this, currentTarget: this, preventDefault() {} });
    }
  }
}

function findAll(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const ch of root.children || []) findAll(ch, pred, out);
  return out;
}
function findById(root, id) { return findAll(root, (n) => n.id === id)[0] || null; }

function runStandaloneUnitTests() {
  const win = { location: { search: '' } };
  win.window = win; win.self = win;
  const ctx = vm.createContext({ window: win, self: win, Object, Array, Set, String, Number, Boolean, RegExp, JSON, URL, console });
  vm.runInContext(fs.readFileSync(path.join(SIDECAR_DIR, 'mdm_settings_ui.js'), 'utf-8'), ctx, { filename: 'mdm_settings_ui.js' });
  const mdm = win.WVMdmSettings;
  assert.ok(mdm && typeof mdm.buildAndValidate === 'function', 'WVMdmSettings exported');

  // 1. Enterprise minimal preset passes and preserves Metadata-only logging
  const minRes = mdm.buildAndValidate(mdm.makePresetDraft('enterprise-minimal', 'wv-pilot-proj-01'));
  assert.equal(minRes.ok, true);
  assert.equal(minRes.metadataLoggingPreserved, true);
  assert.equal(minRes.metadataLoggingBypassed, false);
  assert.equal(minRes.payload.authControls.gcpProjectId, 'wv-pilot-proj-01');
  assert.equal(minRes.payload.authControls.licenseType, 'enterprise');

  // 2. dependentRequired fails when gcpLocation is missing while gcpProjectId is set
  const depErr = mdm.buildAndValidate({ gcpProjectId: 'wv-pilot-proj-01', gcpLocation: '', licenseType: 'enterprise' });
  assert.equal(depErr.ok, false);
  assert.ok(depErr.errors.some((e) => e.includes('dependentRequired')), 'Expected dependentRequired error');

  // 3. wifProvider regex checks
  const badWif = mdm.buildAndValidate({ wifProvider: 'locations/global/workforcePools/../providers/x' });
  assert.equal(badWif.ok, false);
  const okWif = mdm.buildAndValidate({
    gcpProjectId: 'wv-pilot-proj-01',
    gcpLocation: 'us',
    licenseType: 'enterprise',
    wifProvider: '//iam.googleapis.com/locations/global/workforcePools/wv-pool/providers/entra-oidc'
  });
  assert.equal(okWif.ok, true);

  // 4. Marketplace Lock triggers Cloud Console precedence reminder on enterprise
  const mpRes = mdm.buildAndValidate(mdm.makePresetDraft('enterprise-marketplace-lock', 'wv-pilot-proj-01'));
  assert.equal(mpRes.ok, true);
  assert.equal(mpRes.payload.pluginControls.pluginsDisabled, false);
  assert.equal(mpRes.payload.pluginControls.marketplaceDisabled, true);
  assert.ok(mpRes.warnings.some((w) => w.includes('Precedence reminder')), 'Expected Cloud Console precedence reminder');

  // 5. Gateway + PayGo bypass Metadata-only logging + block loopback/http gateway
  const paygoRes = mdm.buildAndValidate(mdm.makePresetDraft('paygo-hardened', 'wv-pilot-proj-01'));
  assert.equal(paygoRes.ok, true);
  assert.equal(paygoRes.metadataLoggingBypassed, true);
  assert.ok(paygoRes.warnings.some((w) => w.includes('Metadata-only logging')), 'Expected Metadata-only logging warning');

  const badGw = mdm.buildAndValidate({ gatewayEnabled: true, gatewayEndpoint: 'http://127.0.0.1:8080' });
  assert.equal(badGw.ok, false);

  const badCa = mdm.buildAndValidate({ caCertPath: '../relative/ca.pem' });
  assert.equal(badCa.ok, false);

  // 6. Deploy & rollback commands present for all 3 OSes cleanly without orbit/ob-admin strings
  const cmds = mdm.buildMdmDeployCommands();
  for (const k of ['macosDeploy', 'macosRollback', 'windowsDeploy', 'windowsRollback', 'linuxDeploy', 'linuxRollback']) {
    assert.ok(cmds[k] && cmds[k].includes('admin_settings.json'), `Missing command ${k}`);
    assert.ok(!/orbit|ob-admin|wave4/i.test(cmds[k]), `Unexpected reference in command ${k}`);
  }
}

async function runFullAppDomTests() {
  const announcements = JSON.parse(fs.readFileSync(path.join(SIDECAR_DIR, 'announcements.json'), 'utf-8'));
  const playbooks = [
    'admin-project-bootstrap', 'admin-iam-drift-audit', 'admin-wif-entra-setup',
    'admin-model-lifecycle', 'wv-admin-update', 'admin-sharepoint-preflight',
    'admin-adoption-dashboard', 'admin-user-spend-caps', 'admin-mdm-policy'
  ].map((id) => ({
    id,
    title: id,
    category: 'Configurations & Governance',
    risk: id === 'admin-mdm-policy' ? 'Read-Only / Explicit OS Confirm' : 'Read-Only',
    roles: 'IT Admin',
    summary: `Summary for ${id}`,
    prompt: `/${id} test`
  }));

  const htmlTabs = ['admin', 'playbooks', 'dashboards', 'security', 'tokenomics', 'permissions', 'mdm'];
  const docRoot = new FakeNode('body');
  const nav = new FakeNode('nav'); nav.className = 'tabs';
  const tabBtns = htmlTabs.map((t, i) => {
    const b = new FakeNode('button');
    b.className = 'tab-btn' + (i === 0 ? ' active' : '');
    b.setAttribute('data-tab', t);
    b.textContent = t;
    nav.appendChild(b);
    return b;
  });
  const viewRoot = new FakeNode('main'); viewRoot.id = 'view-root';
  const toast = new FakeNode('div'); toast.id = 'toast';
  const drawer = new FakeNode('div'); drawer.id = 'project-drawer'; drawer.className = 'project-drawer hidden';
  const headerSub = new FakeNode('div'); headerSub.id = 'header-sub';
  const pillBtn = new FakeNode('button'); pillBtn.id = 'btn-project-pill';
  const pillLbl = new FakeNode('span'); pillLbl.id = 'project-pill-label';
  const pillDot = new FakeNode('span'); pillDot.id = 'project-dot';
  pillBtn.appendChild(pillLbl); pillBtn.appendChild(pillDot);
  const btnTheme = new FakeNode('button'); btnTheme.id = 'btn-theme';
  const btnRef = new FakeNode('button'); btnRef.id = 'btn-refresh';
  [nav, drawer, viewRoot, toast, headerSub, pillBtn, btnTheme, btnRef].forEach((n) => docRoot.appendChild(n));

  const fakeDoc = {
    body: docRoot,
    documentElement: new FakeNode('html'),
    activeElement: null,
    readyState: 'complete',
    createElement: (t) => new FakeNode(t),
    createElementNS: (_ns, t) => new FakeNode(t),
    createTextNode: (t) => { const n = new FakeNode('#text'); n.textContent = String(t); return n; },
    getElementById: (id) => findById(docRoot, id),
    querySelectorAll: (sel) => sel === '.tab-btn' ? tabBtns : [],
    addEventListener: () => {},
  };

  const dispatchedPrompts = [];
  const toggledConvs = [];
  let clipboardFail = true;
  const fakeWin = {
    location: { search: '?entrypoint=sidebar' },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: fakeDoc,
    navigator: {
      clipboard: {
        writeText: async () => { if (clipboardFail) throw new Error('blocked'); }
      }
    },
    addEventListener: () => {},
    sidecar: {
      conversationId: null,
      agent: {
        startConversation: async (p, t) => { dispatchedPrompts.push({ p, t }); return { conversationId: 'conv-mdm-1' }; }
      },
      ui: {
        toggleConversation: (cid) => { toggledConvs.push(cid); }
      }
    },
    fetch: async (url) => {
      if (String(url).includes('/api/state')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            suite: { name: 'WV Admin Center', version: '1.7.4', releaseTag: 'wv-admin-v1.7.4', watermarkId: 'PF-WV-ADMIN' },
            config: { projectId: 'wv-eval-proj-123', region: 'us-east4', domain: 'agency.wv.gov', groupEmail: 'wv-deployers@agency.wv.gov', recentProjects: ['wv-eval-proj-123'] },
            prefs: { dismissedWhatsNewId: '' },
            gcloud: { activeProject: 'wv-eval-proj-123', projects: ['wv-eval-proj-123'] },
            snapshot: { projectId: 'wv-eval-proj-123', sampleData: true, funnel: { provisioned: 10, active: 5, mau: 5 }, tokenEconomics: {}, dataStores: [], cloudRunServices: [] },
            tasks: [],
            announcements,
            playbooks,
            roleTiers: [],
            auditTail: []
          })
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    }
  };
  fakeWin.window = fakeWin; fakeWin.self = fakeWin;

  const ctx = vm.createContext({
    window: fakeWin, self: fakeWin, document: fakeDoc, navigator: fakeWin.navigator, fetch: fakeWin.fetch,
    URL, URLSearchParams, Set, Map, Array, Object, JSON, Promise, Date, Math, RegExp, Error, Number, String, Boolean,
    encodeURIComponent, setTimeout, clearTimeout, console
  });
  for (const jsName of ['wv_showcase_ui.js', 'mdm_settings_ui.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(SIDECAR_DIR, jsName), 'utf-8'), ctx, { filename: jsName });
  }
  await new Promise((r) => setTimeout(r, 40));

  // Verify What's New points to MDM tab on v1.7.0 and Playbooks has 9 cards
  tabBtns[1].click(); // playbooks
  assert.equal(findAll(viewRoot, (n) => n.getAttribute('data-playbook')).length, 9, 'Expected 9 playbook cards');
  assert.ok(findAll(viewRoot, (n) => n.getAttribute('data-playbook') === 'admin-mdm-policy').length === 1, 'Expected admin-mdm-policy card');

  // Verify MDM Policy tab renders cleanly and zero orbit / Zero-PII phrasing appears
  tabBtns[6].click(); // mdm
  assert.equal(findById(viewRoot, 'mdm-metadata-badge')?.textContent, 'Metadata-Only Logging Preserved (100%)');
  assert.ok(findById(viewRoot, 'mdm-json-preview').textContent.includes('wv-eval-proj-123'));

  // Test PayGo preset switches badge cleanly to bypassed warning
  findById(viewRoot, 'btn-mdm-preset-paygo').click();
  assert.equal(findById(viewRoot, 'mdm-metadata-badge')?.textContent, 'Metadata Logging Bypassed (Gateway / PayGo)');
  assert.ok(findById(viewRoot, 'mdm-validation-warnings')?.textContent.includes('Metadata-only logging'));

  // Test WV Suite Marketplace Lock preset
  findById(viewRoot, 'btn-mdm-preset-marketplace-lock').click();
  assert.ok(findById(viewRoot, 'mdm-json-preview').textContent.includes('"marketplaceDisabled": true'));

  // Test OS command switcher (Windows / Linux)
  findById(viewRoot, 'btn-mdm-os-windows').click();
  assert.ok(findById(viewRoot, 'mdm-deploy-cmd').textContent.includes('ProgramData'));
  findById(viewRoot, 'btn-mdm-os-linux').click();
  assert.ok(findById(viewRoot, 'mdm-deploy-cmd').textContent.includes('/etc/antigravity/admin_settings.json'));

  // Test Copy JSON failure reports blocked toast instead of "Copied"
  findById(viewRoot, 'btn-mdm-copy-json').click();
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(!toast.textContent.startsWith('Copied'), 'Clipboard failure must not show Copied toast');
  clipboardFail = false;
  findById(viewRoot, 'btn-mdm-copy-json').click();
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(toast.textContent.startsWith('Copied'), 'Clipboard success should show Copied toast');

  // Test Sidebar Run /admin-mdm-policy -> button uses startConversation + toggleConversation
  findById(viewRoot, 'btn-mdm-run-playbook').click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(dispatchedPrompts.length, 1);
  assert.ok(dispatchedPrompts[0].p.startsWith('/admin-mdm-policy'));
  assert.equal(toggledConvs[0], 'conv-mdm-1');

  // Check brand isolation & wording across all 7 tabs
  for (const tb of tabBtns) {
    tb.click();
    const txt = viewRoot.textContent;
    assert.ok(!/zero-pii/i.test(txt), `Zero-PII wording leaked in tab ${tb.getAttribute('data-tab')}`);
    assert.ok(!/\borbit-|ob-admin/i.test(txt), `Orbit branding leaked in tab ${tb.getAttribute('data-tab')}`);
  }
}

runStandaloneUnitTests();
await runFullAppDomTests();
console.log('ALL WV MDM POLICY UNIT & 7-TAB DOM TESTS PASSED.');
