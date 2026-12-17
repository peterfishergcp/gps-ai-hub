import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  loadConfig,
  parseUserPrincipal,
  parseLogEntry,
  evaluate,
  makeApp,
  makeServer,
  makeDenyPolicyBackend,
  validateWebhookUrl,
  extractIapUserEmail,
  sendAlertWebhook,
  formatBillingMonth,
  formatBillingWeekKey,
  estimateCostFromTokenRateCard,
  computeEffectiveMeters,
  fetchRatev2WindowAnchor,
  DENY_POLICY_SENTINEL_SUBJECT,
  DENY_POLICY_PRINCIPAL_WARN_THRESHOLD,
} from '../server.mjs';

const env = {
  PROJECT_ID: 'demo-project',
  CAP_GROUP_EMAIL: 'agy-spend-capped@example.edu',
  MONTHLY_CAP_USD: '10',
  VELOCITY_CAP_USD: '4',
  VELOCITY_WINDOW_MIN: '5',
  COOLDOWN_MIN: '60',
  ENFORCEMENT_MODE: 'enforce',
};
const { cfg } = loadConfig(env);
const LOG = 'projects/demo-project/logs/businessaicode.googleapis.com%2Finference_response';
const T0 = Date.parse('2026-12-10T12:00:00Z');

let seq = 0;
function entry(usd, over = {}) {
  seq += 1;
  return {
    logName: LOG,
    insertId: `id${seq}`,
    timestamp: new Date(T0).toISOString(),
    labels: { user_id: 'user:Alice@Example.edu' },
    jsonPayload: {
      metadata: { quotaUnitsConsumedWtu: '22036', estimatedPaygCostUsd: usd, totalTokenCount: '128025' },
      output: { candidates: [{ messages: [{ content: 'SECRET PROMPT TEXT' }] }] },
    },
    ...over,
  };
}

// In-memory stand-ins for Firestore and the Cloud Identity group.
function fakes() {
  const docs = new Map();
  const members = new Set();
  const setPath = (obj, path, v) => {
    const parts = path.split('.');
    let node = obj;
    for (const p of parts.slice(0, -1)) node = node[p] ??= {};
    if (v === undefined) delete node[parts.at(-1)];
    else node[parts.at(-1)] = v instanceof Date ? v.toISOString() : v;
  };
  const store = {
    async addUsage(u, minute) {
      if (docs.has(`seen/${u.insertId}`)) return null;
      docs.set(`seen/${u.insertId}`, {});
      const docKey = u.docKey || u.email;
      const key = `usage/${u.month}_${docKey}`;
      const d = docs.get(key) || {
        user: u.email,
        month: u.month,
        docKey,
        principal: u.principal || `principal://goog/subject/${u.email}`,
        principalKind: u.principalKind || 'google',
        usd: 0,
        inQuotaUsd: 0,
        overageUsd: 0,
        thirdPartyUsd: 0,
        wk: {},
        wtu: 0,
        tokens: 0,
        calls: 0,
        vb: {},
      };
      const inQ = Number(u.inQuotaUsd ?? u.usd ?? 0);
      const ovg = Number(u.overageUsd ?? 0);
      const tp = Number(u.thirdPartyUsd ?? 0);
      d.usd += u.usd;
      d.inQuotaUsd += inQ;
      d.overageUsd += ovg;
      d.thirdPartyUsd += tp;
      if (u.weekKey) {
        d.weekKey = u.weekKey;
        d.wk[u.weekKey] = (d.wk[u.weekKey] || 0) + inQ;
      }
      d.wtu += u.wtu; d.tokens += u.tokens; d.calls += 1;
      d.vb[`m${minute}`] = (d.vb[`m${minute}`] || 0) + u.usd;
      docs.set(key, d);
      return d.usd;
    },
    async get(coll, id) { return docs.get(`${coll}/${id}`) || null; },
    async patch(coll, id, fields) {
      const d = docs.get(`${coll}/${id}`) || {};
      for (const [k, v] of Object.entries(fields)) setPath(d, k, v);
      docs.set(`${coll}/${id}`, d);
    },
    async createAuditLog(id, fields) {
      const key = `audit_log/${id}`;
      if (docs.has(key)) throw new Error('audit_log doc already exists');
      const d = {};
      for (const [k, v] of Object.entries(fields)) setPath(d, k, v);
      docs.set(key, d);
      return id;
    },
    async blockedDocs() {
      return [...docs.entries()].filter(([k, d]) => k.startsWith('usage/') && ['capped', 'cooldown'].includes(d.state)).map(([, d]) => d);
    },
  };
  const group = {
    async add(e) { members.add(e); },
    async remove(e) { members.delete(e); },
    async members() { return [...members]; },
  };
  return { docs, members, store, group };
}

function httpReq(port, method, pathWithQuery, headers = {}, bodyObj = undefined) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj === undefined ? '' : typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
    const req = http.request({ host: '127.0.0.1', port, path: pathWithQuery, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function httpGet(port, pathWithQuery, headers = {}) {
  return httpReq(port, 'GET', pathWithQuery, headers);
}

test('config validation rejects missing values', () => {
  assert.ok(loadConfig({}).errors.length >= 3);
  assert.equal(loadConfig(env).errors.length, 0);
  assert.equal(loadConfig({ ...env, ENFORCEMENT_MODE: '' }).cfg.enforce, false);
});

test('parseLogEntry reads only user and metadata', () => {
  const u = parseLogEntry(entry(0.0440727), cfg);
  assert.equal(u.email, 'alice@example.edu');
  assert.equal(u.usd, 0.0440727);
  assert.equal(u.wtu, 22036);
  assert.equal(u.tokens, 128025);
  assert.equal(u.month, '2026-12');
  assert.ok(!JSON.stringify(u).includes('SECRET'));
});

test('parseLogEntry skips other logs, unknown users and bad ids', () => {
  assert.equal(parseLogEntry(entry(1, { logName: 'projects/x/logs/other' }), cfg).skip, 'other_log');
  assert.equal(parseLogEntry(entry(1, { labels: { user_id: 'unknown' } }), cfg).skip, 'unattributed_user');
  assert.equal(parseLogEntry(entry(1, { labels: { user_id: 'user:a/b@x.edu' } }), cfg).skip, 'unattributed_user');
  assert.equal(parseLogEntry(entry(1, { insertId: '../x' }), cfg).skip, 'bad_insert_id');
  assert.equal(parseLogEntry(null, cfg).skip, 'not_an_entry');
});

test('cost basis and fallbacks', () => {
  const noCost = entry(undefined);
  delete noCost.jsonPayload.metadata.estimatedPaygCostUsd;
  assert.deepEqual([parseLogEntry(noCost, cfg).usd, parseLogEntry(noCost, cfg).priced], [0, false]);
  const withRate = { ...cfg, fallbackUsdPerMillionWtu: 2 };
  assert.ok(Math.abs(parseLogEntry({ ...noCost, insertId: 'r1' }, withRate).usd - 0.044072) < 1e-9);
  const e = entry(0.5);
  e.jsonPayload.metadata.actualOverageChargeUsd = 0.2;
  assert.equal(parseLogEntry(e, { ...cfg, costBasis: 'overage' }).usd, 0.2);
  assert.equal(parseLogEntry(entry(0.5), { ...cfg, costBasis: 'overage' }).usd, 0);
  assert.equal(parseLogEntry(entry(-5), cfg).usd, 0);
});

test('evaluate thresholds', () => {
  const base = { prevUsd: 0, windowUsd: 0, state: undefined, capUsd: 10, exempt: false };
  assert.deepEqual(evaluate({ ...base, usd: 4 }, cfg), { action: 'none', newAlerts: [] });
  assert.deepEqual(evaluate({ ...base, usd: 5 }, cfg).newAlerts, [50]);
  assert.deepEqual(evaluate({ ...base, prevUsd: 5, usd: 9 }, cfg).newAlerts, [80]);
  assert.deepEqual(evaluate({ ...base, prevUsd: 9, usd: 9.5 }, cfg).newAlerts, []);
  assert.deepEqual(evaluate({ ...base, usd: 11 }, cfg).newAlerts, [50, 80]);
  assert.equal(evaluate({ ...base, usd: 10 }, cfg).action, 'cap');
  assert.equal(evaluate({ ...base, usd: 10, state: 'capped' }, cfg).action, 'none');
  assert.equal(evaluate({ ...base, usd: 4, windowUsd: 4 }, cfg).action, 'cooldown');
  assert.equal(evaluate({ ...base, usd: 4, windowUsd: 4, state: 'cooldown' }, cfg).action, 'none');
  assert.equal(evaluate({ ...base, usd: 99, exempt: true }, cfg).action, 'none');
});

test('cap flow: count, dedupe, block, top-up release', async () => {
  const f = fakes();
  const app = makeApp({ ...cfg, velocityCapUsd: 0 }, f.store, f.group, () => T0);
  const first = entry(6);
  assert.deepEqual(await app.handleEntry(first), { counted: true, action: 'none' });
  assert.deepEqual(await app.handleEntry(first), { counted: false, reason: 'duplicate' });
  assert.equal(f.members.size, 0);
  assert.equal((await app.handleEntry(entry(5))).action, 'cap');
  assert.ok(f.members.has('alice@example.edu'));
  const doc = f.docs.get('usage/2026-12_alice@example.edu');
  assert.equal(doc.state, 'capped');
  assert.equal(doc.usd, 11);
  assert.equal((await app.sweep()).released, 0);
  f.docs.set('overrides/alice@example.edu', { monthlyCapUsd: 20 });
  assert.equal((await app.sweep()).released, 1);
  assert.equal(f.members.size, 0);
  assert.equal(doc.state, 'ok');
});

test('velocity cooldown lifts after the window, monitor mode never touches the group', async () => {
  const f = fakes();
  let t = T0;
  const app = makeApp(cfg, f.store, f.group, () => t);
  assert.equal((await app.handleEntry(entry(4.5))).action, 'cooldown');
  assert.ok(f.members.has('alice@example.edu'));
  t = T0 + 30 * 60_000;
  assert.equal((await app.sweep()).released, 0);
  t = T0 + 61 * 60_000;
  assert.equal((await app.sweep()).released, 1);
  assert.equal(f.members.size, 0);

  const m = fakes();
  const monitor = makeApp({ ...cfg, enforce: false }, m.store, m.group, () => T0);
  assert.equal((await monitor.handleEntry(entry(50))).action, 'cap');
  assert.equal(m.members.size, 0);
  assert.equal(m.docs.get('usage/2026-12_alice@example.edu').enforced, false);
});

test('exempt users are metered but never blocked', async () => {
  const f = fakes();
  const app = makeApp({ ...cfg, exempt: new Set(['alice@example.edu']) }, f.store, f.group, () => T0);
  assert.equal((await app.handleEntry(entry(500))).action, 'none');
  assert.equal(f.members.size, 0);
});

test('monthly reset releases last month, keeps this month', async () => {
  const f = fakes();
  let t = T0;
  const app = makeApp({ ...cfg, velocityCapUsd: 0 }, f.store, f.group, () => t);
  await app.handleEntry(entry(12));
  f.members.add('bob@example.edu'); // capped by hand or by last month
  assert.equal((await app.reset()).removed, 1);
  assert.deepEqual([...f.members], ['alice@example.edu']);
  // 2027-01-01T08:05:00Z is 2027-01-01 00:05 PST (America/Los_Angeles billing rollover)
  t = Date.parse('2027-01-01T08:05:00Z');
  const r = await app.reset();
  assert.equal(r.closed, 1);
  assert.equal(r.removed, 1);
  assert.equal(f.members.size, 0);
});

test('sweep keeps going when one account fails', async () => {
  const f = fakes();
  const app = makeApp({ ...cfg, velocityCapUsd: 0 }, f.store, f.group, () => T0);
  f.docs.set('usage/2026-12_gone@example.edu', { user: 'gone@example.edu', month: '2026-12', usd: 99, state: 'capped', groupSynced: false });
  f.docs.set('usage/2026-12_carol@example.edu', { user: 'carol@example.edu', month: '2026-12', usd: 1, state: 'capped', groupSynced: true });
  f.members.add('carol@example.edu');
  const realAdd = f.group.add;
  f.group.add = async (e) => { if (e.startsWith('gone@')) throw new Error('group add HTTP 404'); return realAdd(e); };
  const r = await app.sweep();
  assert.equal(r.errors, 1);
  assert.equal(r.released, 1);
  assert.ok(!f.members.has('carol@example.edu'));
});

test('sweep records the service mode and default cap for dashboards', async () => {
  const f = fakes();
  await makeApp({ ...cfg, enforce: false }, f.store, f.group, () => T0).sweep();
  const st = f.docs.get('status/service');
  assert.equal(st.mode, 'monitor');
  assert.equal(st.monthlyCapUsd, 10);
  assert.equal(st.updatedAt, new Date(T0).toISOString());
  await makeApp(cfg, f.store, f.group, () => T0).sweep();
  assert.equal(f.docs.get('status/service').mode, 'enforce');
});

test('validateWebhookUrl allows https public hooks and rejects http, file, metadata, and private IPs', () => {
  assert.equal(validateWebhookUrl('').ok, true);
  assert.equal(validateWebhookUrl('https://hooks.agency.example.gov/spend-alerts').ok, true);
  for (const bad of [
    'http://hooks.agency.example.gov/spend-alerts',
    'file:///etc/passwd',
    'https://169.254.169.254/computeMetadata/v1/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://localhost/hook',
    'https://127.0.0.1:8443/hook',
    'https://10.0.0.5/hook',
    'https://192.168.1.10/hook',
    'https://user:pass@hooks.agency.example.gov/hook',
    'not-a-url',
  ]) {
    assert.equal(validateWebhookUrl(bad).ok, false, `expected reject for ${bad}`);
  }
  const badCfg = loadConfig({ ...env, ALERT_WEBHOOK_URL: 'http://insecure.example.gov/hook' });
  assert.ok(badCfg.errors.some((e) => e.includes('https://')));
  const badEmail = loadConfig({ ...env, IT_CONTACT_EMAIL: 'not an email' });
  assert.ok(badEmail.errors.some((e) => e.includes('IT_CONTACT_EMAIL')));
});

test('webhook alerting fires on 50%, 80%, user_capped, and user_cooldown with metadata-only payload and fail-open resilience', async () => {
  const delivered = [];
  const { cfg: alertCfg, errors } = loadConfig({
    ...env,
    VELOCITY_CAP_USD: '0',
    ALERT_WEBHOOK_URL: 'https://hooks.agency.example.gov/alerts',
    IT_CONTACT_EMAIL: 'ai-helpdesk@example.edu',
  });
  assert.equal(errors.length, 0);

  const mockFetch = async (url, opts) => {
    delivered.push({ url, method: opts.method, redirect: opts.redirect, body: JSON.parse(opts.body) });
    return { ok: true, status: 200 };
  };

  const f = fakes();
  const app = makeApp(alertCfg, f.store, f.group, () => T0, (alert) => sendAlertWebhook(alertCfg, alert, mockFetch));

  await app.handleEntry(entry(5.5)); // crosses 50%
  await app.handleEntry(entry(3.0)); // crosses 80% (8.5)
  await app.handleEntry(entry(2.0)); // crosses 100% -> user_capped (10.5)

  assert.equal(delivered.length, 3);
  assert.deepEqual(
    delivered.map((d) => [d.body.event, d.body.percent, d.body.user, d.body.monthlyCapUsd, d.body.mode, d.body.itContactEmail]),
    [
      ['spend_alert', 50, 'alice@example.edu', 10, 'enforce', 'ai-helpdesk@example.edu'],
      ['spend_alert', 80, 'alice@example.edu', 10, 'enforce', 'ai-helpdesk@example.edu'],
      ['user_capped', 100, 'alice@example.edu', 10, 'enforce', 'ai-helpdesk@example.edu'],
    ],
  );
  // Zero prompts, code, or responses in any webhook payload; redirect: manual enforced
  for (const d of delivered) {
    assert.equal(d.redirect, 'manual');
    assert.equal(JSON.stringify(d.body).includes('SECRET'), false);
    assert.deepEqual(Object.keys(d.body).sort(), ['event', 'itContactEmail', 'mode', 'monthlyCapUsd', 'percent', 'user']);
  }

  // Velocity cooldown also notifies webhook with event='user_cooldown'
  const cdEvents = [];
  const cdCfg = { ...alertCfg, velocityCapUsd: 4 };
  const fCd = fakes();
  const cdApp = makeApp(cdCfg, fCd.store, fCd.group, () => T0, async (alert) => { cdEvents.push(alert); });
  await cdApp.handleEntry(entry(4.5));
  assert.equal(cdEvents.length, 1);
  assert.equal(cdEvents[0].event, 'user_cooldown');
  assert.equal(cdEvents[0].percent, 100);

  // Fail-open: webhook failure (throw or HTTP 500) must NEVER block metering or enforcement
  const fFail = fakes();
  const failFetch = async () => { throw new Error('webhook timeout'); };
  const failApp = makeApp(alertCfg, fFail.store, fFail.group, () => T0, (alert) => sendAlertWebhook(alertCfg, alert, failFetch));
  const res = await failApp.handleEntry(entry(12));
  assert.deepEqual(res, { counted: true, action: 'cap', capReason: 'monthly' });
  assert.ok(fFail.members.has('alice@example.edu'));
});

test('GET /me enforces IAP x-goog-authenticated-user-email (401 fail-closed) and isolates single-user current UTC month totals', async () => {
  assert.equal(extractIapUserEmail({}), null);
  assert.equal(extractIapUserEmail({ 'x-goog-authenticated-user-email': 'not-an-email' }), null);
  assert.equal(extractIapUserEmail({ 'x-goog-authenticated-user-email': 'accounts.google.com:Alice@Example.edu' }), 'alice@example.edu');

  const f = fakes();
  const { cfg: meCfg } = loadConfig({ ...env, VELOCITY_CAP_USD: '0', IT_CONTACT_EMAIL: 'it-help@example.edu' });
  const app = makeApp(meCfg, f.store, f.group, () => T0);

  // Seed Alice and Bob in current month, plus Alice in a previous month
  await app.handleEntry(entry(8.5, { labels: { user_id: 'user:alice@example.edu' } }));
  await app.handleEntry(entry(99.0, { labels: { user_id: 'user:bob@example.edu' } }));
  f.docs.set('usage/2026-11_alice@example.edu', { user: 'alice@example.edu', month: '2026-11', usd: 50, state: 'closed' });
  f.docs.set('overrides/bob@example.edu', { monthlyCapUsd: 200 });

  const srv = makeServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();

  try {
    // Missing / malformed header -> 401 fail-closed
    const rMissing = await httpGet(port, '/me');
    assert.equal(rMissing.status, 401);
    assert.equal(rMissing.headers['cache-control'], 'no-store');
    assert.equal(rMissing.headers['x-content-type-options'], 'nosniff');

    const rBad = await httpGet(port, '/me', { 'x-goog-authenticated-user-email': 'accounts.google.com:../bad' });
    assert.equal(rBad.status, 401);

    // Authenticated Alice sees ONLY Alice's current UTC month totals even if ?user=bob@example.edu is passed
    const rAlice = await httpGet(port, '/me?user=bob@example.edu', {
      'x-goog-authenticated-user-email': 'accounts.google.com:Alice@Example.edu',
    });
    assert.equal(rAlice.status, 200);
    assert.equal(rAlice.body.user, 'alice@example.edu');
    assert.equal(rAlice.body.month, '2026-12');
    assert.equal(rAlice.body.usd, 8.5);
    assert.equal(rAlice.body.capUsd, 10);
    assert.equal(rAlice.body.percent, 85);
    assert.equal(rAlice.body.state, 'ok');
    assert.equal(rAlice.body.mode, 'enforce');
    assert.equal(rAlice.body.itContactEmail, 'it-help@example.edu');
    assert.equal(JSON.stringify(rAlice.body).includes('bob@example.edu'), false);

    // Authenticated Bob gets Bob's override cap ($200)
    const rBob = await httpGet(port, '/me', { 'x-goog-authenticated-user-email': 'bob@example.edu' });
    assert.equal(rBob.status, 200);
    assert.equal(rBob.body.user, 'bob@example.edu');
    assert.equal(rBob.body.usd, 99);
    assert.equal(rBob.body.capUsd, 200);
    assert.equal(rBob.body.percent, 49.5);

    // New user with no usage doc yet returns clean $0 / state ok
    const rNew = await httpGet(port, '/me', { 'x-goog-authenticated-user-email': 'accounts.google.com:carol@example.edu' });
    assert.equal(rNew.status, 200);
    assert.equal(rNew.body.user, 'carol@example.edu');
    assert.equal(rNew.body.usd, 0);
    assert.equal(rNew.body.percent, 0);
    assert.equal(rNew.body.state, 'ok');
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('parseUserPrincipal parses standard Google and WIF principals and rejects malformed values', () => {
  const g1 = parseUserPrincipal('user:Alice@Agency.gov');
  assert.deepEqual(g1, {
    kind: 'google',
    principal: 'principal://goog/subject/alice@agency.gov',
    poolId: null,
    subject: 'alice@agency.gov',
    email: 'alice@agency.gov',
    display: 'alice@agency.gov',
    docKey: 'alice@agency.gov',
  });

  const g2 = parseUserPrincipal('principal://goog/subject/Bob@Agency.gov');
  assert.equal(g2.kind, 'google');
  assert.equal(g2.docKey, 'bob@agency.gov');

  const wEmail = parseUserPrincipal(
    'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/Alice@Agency.gov'
  );
  assert.deepEqual(wEmail, {
    kind: 'wif',
    principal: 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/Alice@Agency.gov',
    poolId: 'state-entra',
    subject: 'Alice@Agency.gov',
    email: 'alice@agency.gov',
    display: 'alice@agency.gov',
    docKey: 'wif_state-entra_alice@agency.gov',
  });

  const wOid = parseUserPrincipal(
    'principal://iam.googleapis.com/locations/global/workforcePools/state-okta/subject/9b1deb4d-3b7d-4bad-9bdd'
  );
  assert.equal(wOid.kind, 'wif');
  assert.equal(wOid.poolId, 'state-okta');
  assert.equal(wOid.subject, '9b1deb4d-3b7d-4bad-9bdd');
  assert.equal(wOid.email, '');
  assert.equal(wOid.display, '9b1deb4d-3b7d-4bad-9bdd');
  assert.equal(wOid.docKey, 'wif_state-okta_9b1deb4d-3b7d-4bad-9bdd');

  for (const bad of [
    '',
    null,
    'unknown',
    'user:a/b@agency.gov',
    'principal://iam.googleapis.com/locations/global/workforcePools/bad_pool/subject/alice@agency.gov',
    'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/a/b',
    'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/..',
    'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/',
    'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/alice bob',
    'principalSet://iam.googleapis.com/locations/global/workforcePools/state-entra/group/g1',
  ]) {
    assert.equal(parseUserPrincipal(bad), null, `expected null for ${String(bad)}`);
  }
});

test('loadConfig validates ENFORCEMENT_BACKEND, optional CAP_GROUP_EMAIL for iam_deny_policy, DENY_POLICY_ID, and WIF_POOL_ID', () => {
  // Default backend remains cloud_identity_group and requires CAP_GROUP_EMAIL
  const def = loadConfig(env);
  assert.equal(def.errors.length, 0);
  assert.equal(def.cfg.enforcementBackend, 'cloud_identity_group');
  assert.equal(def.cfg.denyPolicyId, 'agy-spend-cap-deny');

  // iam_deny_policy does NOT require CAP_GROUP_EMAIL
  const wifCfg = loadConfig({
    PROJECT_ID: 'demo-project',
    MONTHLY_CAP_USD: '25',
    ENFORCEMENT_MODE: 'enforce',
    ENFORCEMENT_BACKEND: 'iam_deny_policy',
    DENY_POLICY_ID: 'custom-wif-deny',
    WIF_POOL_ID: 'state-entra',
  });
  assert.equal(wifCfg.errors.length, 0);
  assert.equal(wifCfg.cfg.enforcementBackend, 'iam_deny_policy');
  assert.equal(wifCfg.cfg.denyPolicyId, 'custom-wif-deny');
  assert.equal(wifCfg.cfg.wifPoolId, 'state-entra');

  // auto requires CAP_GROUP_EMAIL
  const autoNoGroup = loadConfig({
    PROJECT_ID: 'demo-project',
    MONTHLY_CAP_USD: '25',
    ENFORCEMENT_BACKEND: 'auto',
  });
  assert.ok(autoNoGroup.errors.some((e) => e.includes('CAP_GROUP_EMAIL')));

  // Invalid backend / policy id / pool id rejected
  assert.ok(loadConfig({ ...env, ENFORCEMENT_BACKEND: 'bogus' }).errors.some((e) => e.includes('ENFORCEMENT_BACKEND')));
  assert.ok(loadConfig({ ...env, DENY_POLICY_ID: 'BAD/ID' }).errors.some((e) => e.includes('DENY_POLICY_ID')));
  assert.ok(loadConfig({ ...env, WIF_POOL_ID: 'BAD_POOL' }).errors.some((e) => e.includes('WIF_POOL_ID')));
});

test('WIF log parsing and WIF GET /me header resolution (including fail-closed 401)', async () => {
  const wifPrincipal = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/Dana@Agency.gov';
  const wifOidPrincipal = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/oid-abc-123';

  assert.equal(
    extractIapUserEmail({ 'x-goog-authenticated-user-email': `accounts.google.com:${wifPrincipal}` }),
    wifPrincipal
  );
  assert.equal(
    extractIapUserEmail({ 'x-goog-authenticated-user-email': `sts.google.com:${wifPrincipal}` }),
    wifPrincipal
  );
  assert.equal(extractIapUserEmail({ 'x-goog-authenticated-user-email': wifPrincipal }), wifPrincipal);
  assert.equal(
    extractIapUserEmail({ 'x-goog-authenticated-user-email': 'sts.google.com:principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/a/b' }),
    null
  );

  const { cfg: wifCfg, errors } = loadConfig({
    PROJECT_ID: 'demo-project',
    MONTHLY_CAP_USD: '20',
    ENFORCEMENT_MODE: 'monitor',
    ENFORCEMENT_BACKEND: 'iam_deny_policy',
    WIF_POOL_ID: 'state-entra',
  });
  assert.equal(errors.length, 0);

  const parsed = parseLogEntry(entry(7.5, { labels: { user_id: wifPrincipal } }), wifCfg);
  assert.equal(parsed.principalKind, 'wif');
  assert.equal(parsed.principal, wifPrincipal);
  assert.equal(parsed.email, 'dana@agency.gov');
  assert.equal(parsed.docKey, 'wif_state-entra_dana@agency.gov');

  const f = fakes();
  const app = makeApp(wifCfg, f.store, f.group, () => T0);
  await app.handleEntry(entry(7.5, { labels: { user_id: wifPrincipal } }));
  await app.handleEntry(entry(12.0, { labels: { user_id: wifOidPrincipal } }));

  const srv = makeServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    // 1. Direct WIF principal in x-goog-authenticated-user-email
    const rDirect = await httpGet(port, '/me', {
      'x-goog-authenticated-user-email': `sts.google.com:${wifPrincipal}`,
    });
    assert.equal(rDirect.status, 200);
    assert.equal(rDirect.body.user, 'dana@agency.gov');
    assert.equal(rDirect.body.principalKind, 'wif');
    assert.equal(rDirect.body.usd, 7.5);
    assert.equal(rDirect.body.percent, 37.5);

    // 2. Standard IAP email header matched via WIF_POOL_ID
    const rPoolEmail = await httpGet(port, '/me', {
      'x-goog-authenticated-user-email': 'accounts.google.com:dana@agency.gov',
    });
    assert.equal(rPoolEmail.status, 200);
    assert.equal(rPoolEmail.body.principalKind, 'wif');
    assert.equal(rPoolEmail.body.usd, 7.5);

    // 3. Opaque WIF OID correlated via x-goog-authenticated-user-id alongside email header
    const rOid = await httpGet(port, '/me', {
      'x-goog-authenticated-user-email': 'accounts.google.com:oid-user@agency.gov',
      'x-goog-authenticated-user-id': `sts.google.com:${wifOidPrincipal}`,
    });
    assert.equal(rOid.status, 200);
    assert.equal(rOid.body.user, 'oid-abc-123');
    assert.equal(rOid.body.principalKind, 'wif');
    assert.equal(rOid.body.usd, 12);

    // 4. Malformed WIF principal -> fail-closed 401
    const rMalformed = await httpGet(port, '/me', {
      'x-goog-authenticated-user-email': 'sts.google.com:principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/..',
    });
    assert.equal(rMalformed.status, 401);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('makeDenyPolicyBackend handles etag optimistic concurrency, 409 retry, sentinel preservation, limit warning, and members()', async () => {
  const { cfg: wifCfg } = loadConfig({
    PROJECT_ID: 'demo-project',
    MONTHLY_CAP_USD: '10',
    ENFORCEMENT_MODE: 'enforce',
    ENFORCEMENT_BACKEND: 'iam_deny_policy',
    DENY_POLICY_ID: 'agy-spend-cap-deny',
    WIF_POOL_ID: 'state-entra',
  });
  const sentinel = `principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/${DENY_POLICY_SENTINEL_SUBJECT}`;
  const aliceWif = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/alice@agency.gov';
  const bobWif = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/bob@agency.gov';

  let etagNum = 1;
  let forceConflictOnce = true;
  let storedPolicy = {
    name: 'policies/cloudresourcemanager.googleapis.com%2Fprojects%2Fdemo-project/denypolicies/agy-spend-cap-deny',
    etag: 'etag-1',
    displayName: 'Antigravity per-user spend cap (WIF)',
    rules: [
      {
        denyRule: {
          deniedPrincipals: [sentinel],
          deniedPermissions: ['businessaicode.googleapis.com/locations.generateContent'],
        },
      },
    ],
  };
  const calls = [];
  const fakeApi = async (method, url, body) => {
    calls.push({ method, url, etag: body?.etag });
    assert.equal(
      url,
      'https://iam.googleapis.com/v2/policies/cloudresourcemanager.googleapis.com%2Fprojects%2Fdemo-project/denypolicies/agy-spend-cap-deny'
    );
    if (method === 'GET') {
      return { status: 200, ok: true, json: structuredClone(storedPolicy) };
    }
    if (method === 'PUT') {
      if (forceConflictOnce) {
        forceConflictOnce = false;
        etagNum += 1;
        storedPolicy.etag = `etag-${etagNum}`;
        return { status: 409, ok: false, json: { error: { message: 'etag mismatch' } } };
      }
      assert.equal(body.etag, storedPolicy.etag, 'PUT must send current etag');
      etagNum += 1;
      storedPolicy = { ...structuredClone(body), etag: `etag-${etagNum}` };
      return { status: 200, ok: true, json: { name: 'operations/mock-op', done: true } };
    }
    throw new Error(`unexpected method ${method}`);
  };

  const backend = makeDenyPolicyBackend(wifCfg, fakeApi);

  // Add Alice -> hits 409 conflict on first PUT, retries GET with new etag, succeeds on 2nd PUT
  await backend.add(aliceWif);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 2);
  assert.deepEqual(storedPolicy.rules[0].denyRule.deniedPrincipals, [sentinel, aliceWif]);

  // Idempotent add -> no extra PUT
  const putsBefore = calls.filter((c) => c.method === 'PUT').length;
  await backend.add(aliceWif);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, putsBefore);

  // Add Bob and verify members() excludes sentinel
  await backend.add(bobWif);
  assert.deepEqual(await backend.members(), [aliceWif, bobWif]);

  // Remove Alice and Bob -> sentinel stays intact so deniedPrincipals is NEVER empty
  await backend.remove(aliceWif);
  await backend.remove(bobWif);
  assert.deepEqual(storedPolicy.rules[0].denyRule.deniedPrincipals, [sentinel]);
  assert.deepEqual(await backend.members(), []);

  // Even if policy somehow had ONLY aliceWif (no sentinel), removing aliceWif inserts default sentinel
  storedPolicy.rules[0].denyRule.deniedPrincipals = [aliceWif];
  await backend.remove(aliceWif);
  assert.deepEqual(storedPolicy.rules[0].denyRule.deniedPrincipals, [sentinel]);

  // Approaching IAM deny principal limit logs a WARNING
  const crowded = [sentinel];
  for (let i = 0; i < DENY_POLICY_PRINCIPAL_WARN_THRESHOLD - 1; i += 1) {
    crowded.push(`principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/user${i}@agency.gov`);
  }
  storedPolicy.rules[0].denyRule.deniedPrincipals = crowded;
  const origWrite = process.stdout.write;
  const logged = [];
  process.stdout.write = (chunk) => { logged.push(String(chunk)); return true; };
  try {
    await backend.add(bobWif);
  } finally {
    process.stdout.write = origWrite;
  }
  assert.ok(
    logged.some((line) => line.includes('deny_policy_principal_limit_approaching')),
    'should log WARNING when deniedPrincipals reaches limit threshold'
  );
});

test('auto mixed-fleet mode routes Google users to Cloud Identity group and WIF users to IAM v2 deny policy across cap, sweep, and reset', async () => {
  const { cfg: autoCfg, errors } = loadConfig({
    ...env,
    VELOCITY_CAP_USD: '0',
    ENFORCEMENT_BACKEND: 'auto',
    DENY_POLICY_ID: 'agy-spend-cap-deny',
    WIF_POOL_ID: 'state-entra',
  });
  assert.equal(errors.length, 0);

  const f = fakes();
  const deniedPrincipals = new Set();
  const fakeDenyPolicy = {
    async add(p) { deniedPrincipals.add(p); },
    async remove(p) { deniedPrincipals.delete(p); },
    async members() { return [...deniedPrincipals]; },
  };

  let t = T0;
  const app = makeApp(autoCfg, f.store, f.group, () => t, undefined, fakeDenyPolicy);
  const wifUser = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/erin@agency.gov';
  const staleWif = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/stale@agency.gov';

  // Cap one Google user and one WIF user
  assert.equal((await app.handleEntry(entry(12, { labels: { user_id: 'user:alice@example.edu' } }))).action, 'cap');
  assert.equal((await app.handleEntry(entry(12, { labels: { user_id: wifUser } }))).action, 'cap');

  assert.deepEqual([...f.members], ['alice@example.edu'], 'Google user routed to Cloud Identity group');
  assert.deepEqual([...deniedPrincipals], [wifUser], 'WIF user routed to IAM v2 deny policy');

  // Override raises WIF user's cap -> sweep releases WIF user from deny policy only
  f.docs.set('overrides/erin@agency.gov', { monthlyCapUsd: 50 });
  const sw = await app.sweep();
  assert.equal(sw.released, 1);
  assert.equal(deniedPrincipals.size, 0);
  assert.deepEqual([...f.members], ['alice@example.edu']);

  // Seed a stale WIF principal in deny policy and a stale Google user in group -> reset cleans both
  deniedPrincipals.add(staleWif);
  f.members.add('stale-google@example.edu');
  const rMid = await app.reset();
  assert.equal(rMid.removed, 2);
  assert.deepEqual([...f.members], ['alice@example.edu']);
  assert.equal(deniedPrincipals.size, 0);

  // Next month rollover in America/Los_Angeles (00:05 PST = 08:05 UTC) closes Alice's prior month doc and removes Alice from group
  t = Date.parse('2027-01-01T08:05:00Z');
  const rNext = await app.reset();
  assert.equal(rNext.closed, 1);
  assert.equal(rNext.removed, 1);
  assert.equal(f.members.size, 0);
});

test('Idea 1: client_name regex filter skips non-AGY clients and honors ALLOW_EMPTY_CLIENT_NAME', () => {
  const agy1 = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu', client_name: 'antigravity' } }), cfg);
  assert.equal(agy1.skip, undefined);
  assert.equal(agy1.usd, 1);

  const agy2 = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu', client_name: 'ANTIGRAVITY_DESKTOP' } }), cfg);
  assert.equal(agy2.skip, undefined);

  const android = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu', client_name: 'android_studio' } }), cfg);
  assert.equal(android.skip, 'non_agy_client');

  const geWeb = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu', client_name: 'gemini_enterprise_web' } }), cfg);
  assert.equal(geWeb.skip, 'non_agy_client');

  // Empty client_name allowed by default for backward compatibility, rejected when ALLOW_EMPTY_CLIENT_NAME=false
  const emptyAllowed = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu' } }), cfg);
  assert.equal(emptyAllowed.skip, undefined);
  const { cfg: strictCfg, errors } = loadConfig({ ...env, ALLOW_EMPTY_CLIENT_NAME: 'false' });
  assert.equal(errors.length, 0);
  const emptyBlocked = parseLogEntry(entry(1, { labels: { user_id: 'user:alice@example.edu' } }), strictCfg);
  assert.equal(emptyBlocked.skip, 'non_agy_client');
});

test('Idea 1: quotaType (NOOP/REGULAR/OVERAGE) & 3P models separate inQuotaUsd, overageUsd, and thirdPartyUsd', () => {
  // NOOP_QUOTA -> $0.00, priced: true, skipped from billable caps
  const noop = parseLogEntry(
    entry(5.0, {
      jsonPayload: { metadata: { quotaType: 'NOOP_QUOTA', estimatedPaygCostUsd: 5.0, totalTokenCount: '50000' } },
    }),
    cfg
  );
  assert.equal(noop.usd, 0);
  assert.equal(noop.priced, true);
  assert.equal(noop.inQuotaUsd, 0);
  assert.equal(noop.overageUsd, 0);
  assert.equal(noop.thirdPartyUsd, 0);
  assert.equal(noop.quotaType, 'NOOP_QUOTA');

  // REGULAR_QUOTA 1P -> inQuotaUsd only
  const reg = parseLogEntry(
    entry(2.5, {
      labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.8-flash' },
      jsonPayload: { metadata: { quotaType: 'REGULAR_QUOTA', estimatedPaygCostUsd: 2.5 } },
    }),
    cfg
  );
  assert.equal(reg.inQuotaUsd, 2.5);
  assert.equal(reg.overageUsd, 0);
  assert.equal(reg.thirdPartyUsd, 0);

  // OVERAGE_QUOTA 1P -> overageUsd only
  const ovg = parseLogEntry(
    entry(3.25, {
      labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.1-pro' },
      jsonPayload: { metadata: { quotaType: 'OVERAGE_QUOTA', estimatedPaygCostUsd: 3.25 } },
    }),
    cfg
  );
  assert.equal(ovg.inQuotaUsd, 0);
  assert.equal(ovg.overageUsd, 3.25);
  assert.equal(ovg.thirdPartyUsd, 0);

  // 3P Claude / GPT always bypass 1P pool -> overageUsd + thirdPartyUsd (even if quotaType says REGULAR_QUOTA)
  const claude = parseLogEntry(
    entry(4.1, {
      labels: { user_id: 'user:alice@example.edu', model: 'claude-sonnet-5-5', model_provider: 'anthropic' },
      jsonPayload: { metadata: { quotaType: 'REGULAR_QUOTA', estimatedPaygCostUsd: 4.1 } },
    }),
    cfg
  );
  assert.equal(claude.isThirdParty, true);
  assert.equal(claude.inQuotaUsd, 0);
  assert.equal(claude.overageUsd, 4.1);
  assert.equal(claude.thirdPartyUsd, 4.1);

  const gpt = parseLogEntry(
    entry(1.8, {
      labels: { user_id: 'user:alice@example.edu', model: 'gpt-5' },
      jsonPayload: { metadata: { quotaType: 'REGULAR_QUOTA', estimatedPaygCostUsd: 1.8 } },
    }),
    cfg
  );
  assert.equal(gpt.isThirdParty, true);
  assert.equal(gpt.inQuotaUsd, 0);
  assert.equal(gpt.overageUsd, 1.8);
  assert.equal(gpt.thirdPartyUsd, 1.8);
});

test('Idea 1: built-in Model Garden token-count rate card covers verified 1P/3P rates, inclusive/exclusive cliffs, regional uplift, 0% 3P FSP discount, and MODEL_PRICING_JSON', () => {
  // 1P Gemini 4 Carbon ($4/$20, matches -cyber-permissive), Argon ($4/$20), Neon ($3/$15 flat), Hydrogen ($1.50/$7.50)
  const g4Carbon = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gemini-4-carbon-cyber-permissive' },
      jsonPayload: { metadata: { promptTokenCount: '1000000', candidatesTokenCount: '100000' } },
    },
    cfg
  );
  assert.ok(Math.abs(g4Carbon.usd - 6.0) < 1e-6, `expected Carbon 6.00 got ${g4Carbon.usd}`);

  const g4Argon = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gemini-4-argon' },
      jsonPayload: { metadata: { promptTokenCount: '500000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.ok(Math.abs(g4Argon.usd - 3.0) < 1e-6, `expected Argon 3.00 got ${g4Argon.usd}`);

  // 1P Gemini 4 Neon stays flat across 1M context (no >200K cliff): 300K * $3.00 = $0.90; 50K * $15.00 = $0.75 -> $1.65
  const g4Neon = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gemini-4-neon' },
      jsonPayload: { metadata: { promptTokenCount: '300000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.equal(g4Neon.longContext, false);
  assert.ok(Math.abs(g4Neon.usd - 1.65) < 1e-6);

  // 1P Gemini 4 Hydrogen ($1.50/$7.50): 1M in + 100K out = $1.50 + $0.75 = $2.25
  const g4Hydro = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gemini-4-hydrogen' },
      jsonPayload: { metadata: { promptTokenCount: '1000000', candidatesTokenCount: '100000' } },
    },
    cfg
  );
  assert.ok(Math.abs(g4Hydro.usd - 2.25) < 1e-6);

  // 1P Gemini 3.1 Pro <= 200K: 100K prompt (40K cached -> 60K uncached * $2 + 40K * $0.20 = $0.128) + (10K out + 20K thoughts) * $12 = $0.36 -> $0.488
  const g31Std = parseLogEntry(
    {
      logName: LOG,
      insertId: 'tc1',
      timestamp: new Date(T0).toISOString(),
      resource: { labels: { location: 'global' } },
      labels: { user_id: 'user:alice@example.edu', client_name: 'antigravity', model: 'publishers/google/models/gemini-3.1-pro' },
      jsonPayload: {
        metadata: {
          quotaType: 'REGULAR_QUOTA',
          promptTokenCount: '100000',
          cachedContentTokenCount: '40000',
          candidatesTokenCount: '10000',
          thoughtsTokenCount: '20000',
        },
      },
    },
    cfg
  );
  assert.equal(g31Std.priced, true);
  assert.equal(g31Std.pricingSource, 'token_rate_card');
  assert.ok(Math.abs(g31Std.usd - 0.488) < 1e-6, `expected 0.488 got ${g31Std.usd}`);

  // 1P Gemini 3.1 Pro > 200K long-context + regional (us-central1 = 1.10x):
  // 300K prompt (0 cached) * $4.00 = $1.20; 50K out * $18.00 = $0.90; sum $2.10 * 1.10 = $2.31
  const g31LongReg = parseLogEntry(
    {
      logName: LOG,
      insertId: 'tc2',
      timestamp: new Date(T0).toISOString(),
      resource: { labels: { location: 'us-central1' } },
      labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.1-pro' },
      jsonPayload: { metadata: { promptTokenCount: '300000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.ok(Math.abs(g31LongReg.usd - 2.31) < 1e-6, `expected 2.31 got ${g31LongReg.usd}`);

  // 3P Claude Opus 5.5 ($4/$20 flat, NO >200K cliff, matches -high): 300K in * $4 = $1.20 + 50K out * $20 = $1.00 -> $2.20
  const claudeOpus55 = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'claude-opus-5-5-high' },
      jsonPayload: { metadata: { promptTokenCount: '300000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.equal(claudeOpus55.longContext, false);
  assert.equal(claudeOpus55.isThirdParty, true);
  assert.ok(Math.abs(claudeOpus55.usd - 2.2) < 1e-6, `expected Opus 5.5 2.20 got ${claudeOpus55.usd}`);

  // 3P Claude Sonnet 5.5 ($2/$10 flat, NO >200K cliff, matches -medium): 300K in * $2 = $0.60 + 50K out * $10 = $0.50 -> $1.10
  const claudeSonnet55 = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'claude-sonnet-5-5-medium' },
      jsonPayload: { metadata: { promptTokenCount: '300000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.equal(claudeSonnet55.longContext, false);
  assert.ok(Math.abs(claudeSonnet55.usd - 1.1) < 1e-6, `expected Sonnet 5.5 1.10 got ${claudeSonnet55.usd}`);

  // 3P Claude Haiku 5.5 inclusive 100K cliff:
  // 99,999 in -> standard ($0.10/$0.50); 100,000 in -> long-context ($0.50/$2.50): 100K * $0.50 + 20K * $2.50 = $0.05 + $0.05 = $0.10
  const haikuBelow = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'claude-haiku-5-5' },
      jsonPayload: { metadata: { promptTokenCount: '99999', candidatesTokenCount: '20000' } },
    },
    cfg
  );
  assert.equal(haikuBelow.longContext, false);
  assert.ok(Math.abs(haikuBelow.usd - (99999 * 0.1 + 20000 * 0.5) / 1e6) < 1e-6);

  const haikuAt100k = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'claude-haiku-5-5' },
      jsonPayload: { metadata: { promptTokenCount: '100000', candidatesTokenCount: '20000' } },
    },
    cfg
  );
  assert.equal(haikuAt100k.longContext, true);
  assert.ok(Math.abs(haikuAt100k.usd - 0.1) < 1e-6, `expected Haiku 5.5 >=100K 0.10 got ${haikuAt100k.usd}`);

  // 3P gpt-oss-120b ($0.09/$0.36, noRegionalUplift: true -> stays 1.0x even in us-central1)
  const gptOss120b = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'us-central1' } },
      labels: { model: 'gpt-oss-120b' },
      jsonPayload: { metadata: { promptTokenCount: '1000000', candidatesTokenCount: '500000' } },
    },
    cfg
  );
  assert.equal(gptOss120b.regionalMultiplier, 1.0);
  assert.equal(gptOss120b.isThirdParty, true);
  assert.ok(Math.abs(gptOss120b.usd - 0.27) < 1e-6, `expected gpt-oss-120b 0.27 got ${gptOss120b.usd}`);

  // 3P gpt-6.3-astra (>272K long-context cliff): 300K in * $16 + 50K out * $60 = $4.80 + $3.00 = $7.80
  const gptAstra = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gpt-6.3-astra' },
      jsonPayload: { metadata: { promptTokenCount: '300000', candidatesTokenCount: '50000' } },
    },
    cfg
  );
  assert.equal(gptAstra.longContext, true);
  assert.ok(Math.abs(gptAstra.usd - 7.8) < 1e-6);

  // CONTRACT_DISCOUNT_MULTIPLIER=0.80 applies ONLY to 1P Google models; 3P models ALWAYS get 0% FSP discount (1.0x)
  const { cfg: discCfg, errors: e1 } = loadConfig({ ...env, CONTRACT_DISCOUNT_MULTIPLIER: '0.8' });
  assert.equal(e1.length, 0);
  const discounted1p = estimateCostFromTokenRateCard(
    {
      resource: { labels: { location: 'global' } },
      labels: { model: 'gemini-4-carbon' },
      jsonPayload: { metadata: { promptTokenCount: '1000000', candidatesTokenCount: '100000' } },
    },
    discCfg
  );
  assert.equal(discounted1p.discountMultiplier, 0.8);
  assert.ok(Math.abs(discounted1p.usd - 4.8) < 1e-6, `expected discounted 1P Carbon 4.80 got ${discounted1p.usd}`);

  const undiscounted3p = parseLogEntry(
    {
      logName: LOG,
      insertId: 'tc3',
      timestamp: new Date(T0).toISOString(),
      labels: { user_id: 'user:alice@example.edu', model: 'claude-opus-4-6@20260201' },
      jsonPayload: { metadata: { promptTokenCount: '100000', candidatesTokenCount: '20000' } },
    },
    discCfg
  );
  // 100K * $5 + 20K * $25 = $1.00 (NOT discounted to $0.80 because 3P models have 0% FSP discount)
  assert.ok(Math.abs(undiscounted3p.usd - 1.0) < 1e-6, `expected undiscounted 3P Opus 4.6 1.00 got ${undiscounted3p.usd}`);
  assert.equal(undiscounted3p.thirdPartyUsd, undiscounted3p.usd);
  assert.equal(undiscounted3p.inQuotaUsd, 0);

  // Unlisted/synthetic models are NOT guessed (return null -> fall through to WTU fallback or unpriced)
  for (const unlisted of ['gemini-4-pro', 'gemini-4-flash', 'claude-opus-4', 'gpt-5', 'gpt-4o']) {
    assert.equal(
      estimateCostFromTokenRateCard(
        { labels: { model: unlisted }, jsonPayload: { metadata: { promptTokenCount: '10000', candidatesTokenCount: '1000' } } },
        cfg
      ),
      null,
      `unlisted model ${unlisted} must not match built-in card`
    );
  }

  // MODEL_PRICING_JSON override takes precedence over built-in card
  const { cfg: customCfg, errors: e2 } = loadConfig({
    ...env,
    MODEL_PRICING_JSON: JSON.stringify({ 'custom-agency-model': { inPer1M: 10, outPer1M: 40, cacheReadPer1M: 1 } }),
  });
  assert.equal(e2.length, 0);
  const customRes = parseLogEntry(
    {
      logName: LOG,
      insertId: 'tc4',
      timestamp: new Date(T0).toISOString(),
      labels: { user_id: 'user:alice@example.edu', model: 'custom-agency-model' },
      jsonPayload: { metadata: { promptTokenCount: '500000', candidatesTokenCount: '25000' } },
    },
    customCfg
  );
  assert.ok(Math.abs(customRes.usd - 6.0) < 1e-6);

  // Invalid MODEL_PRICING_JSON / BILLING_TIMEZONE / CLIENT_NAME_REGEX rejected by loadConfig
  assert.ok(loadConfig({ ...env, MODEL_PRICING_JSON: '{bad' }).errors.length > 0);
  assert.ok(loadConfig({ ...env, BILLING_TIMEZONE: 'Mars/Olympus_Mons' }).errors.length > 0);
  assert.ok(loadConfig({ ...env, CLIENT_NAME_REGEX: '[unclosed' }).errors.length > 0);
});

test('Idea 3: America/Los_Angeles DST-aware month rollover matches Cloud Billing (PST 08:00Z / PDT 07:00Z)', async () => {
  // Winter PST (UTC-8): 2027-01-01T07:59:59Z is still 2026-12-31 23:59:59 PST -> 2026-12
  assert.equal(formatBillingMonth(Date.parse('2027-01-01T07:59:59Z'), 'America/Los_Angeles'), '2026-12');
  assert.equal(formatBillingMonth(Date.parse('2027-01-01T08:00:00Z'), 'America/Los_Angeles'), '2027-01');

  // Summer PDT (UTC-7): 2026-07-01T06:59:59Z is still 2026-06-30 23:59:59 PDT -> 2026-06
  assert.equal(formatBillingMonth(Date.parse('2026-07-01T06:59:59Z'), 'America/Los_Angeles'), '2026-06');
  assert.equal(formatBillingMonth(Date.parse('2026-07-01T07:00:00Z'), 'America/Los_Angeles'), '2026-07');

  // Reset stays in December at 07:30Z on Jan 1 (23:30 PST) and rolls over at 08:05Z (00:05 PST)
  const f = fakes();
  let t = Date.parse('2026-12-31T20:00:00Z');
  const app = makeApp({ ...cfg, velocityCapUsd: 0 }, f.store, f.group, () => t);
  await app.handleEntry(entry(12, { timestamp: new Date(t).toISOString() }));
  assert.ok(f.members.has('alice@example.edu'));

  t = Date.parse('2027-01-01T07:30:00Z'); // Still Dec 31 23:30 PST!
  const beforeMidnightPt = await app.reset();
  assert.equal(beforeMidnightPt.closed, 0);
  assert.ok(f.members.has('alice@example.edu'));

  t = Date.parse('2027-01-01T08:05:00Z'); // Jan 1 00:05 PST!
  const afterMidnightPt = await app.reset();
  assert.equal(afterMidnightPt.closed, 1);
  assert.equal(afterMidnightPt.removed, 1);
  assert.equal(f.members.size, 0);
});

test('Idea 2: optional WEEKLY_QUOTA_CAP_USD caps weekly in-quota pool usage with capReason=weekly and auto-releases on next 7d window', async () => {
  const anchorSec = Math.floor(Date.parse('2026-12-07T16:00:00Z') / 1000);
  const { cfg: wkCfg, errors } = loadConfig({
    ...env,
    MONTHLY_CAP_USD: '50',
    WEEKLY_QUOTA_CAP_USD: '8',
    WEEKLY_WINDOW_ANCHOR_EPOCH_SEC: String(anchorSec),
    VELOCITY_CAP_USD: '0',
  });
  assert.equal(errors.length, 0);

  const f = fakes();
  let t = Date.parse('2026-12-10T18:00:00Z');
  const app = makeApp(wkCfg, f.store, f.group, () => t);

  // 3P spend ($6) goes to overage/thirdParty, NOT weeklyInQuotaUsd -> should NOT trip weekly pool cap
  const r3p = await app.handleEntry(
    entry(6, {
      timestamp: new Date(t).toISOString(),
      labels: { user_id: 'user:alice@example.edu', model: 'claude-sonnet-5-5', model_provider: 'anthropic' },
      jsonPayload: { metadata: { quotaType: 'REGULAR_QUOTA', estimatedPaygCostUsd: 6 } },
    })
  );
  assert.equal(r3p.action, 'none');
  assert.equal(f.members.size, 0);

  // 1P REGULAR_QUOTA spend ($9) crosses WEEKLY_QUOTA_CAP_USD ($8) while monthly total ($15) < $50 -> capReason='weekly'
  const r1p = await app.handleEntry(
    entry(9, {
      timestamp: new Date(t).toISOString(),
      labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.8-flash' },
      jsonPayload: { metadata: { quotaType: 'REGULAR_QUOTA', estimatedPaygCostUsd: 9 } },
    })
  );
  assert.equal(r1p.action, 'cap');
  assert.equal(r1p.capReason, 'weekly');
  assert.ok(f.members.has('alice@example.edu'));
  const doc = f.docs.get('usage/2026-12_alice@example.edu');
  assert.equal(doc.capReason, 'weekly');
  assert.equal(doc.inQuotaUsd, 9);
  assert.equal(doc.overageUsd, 6);
  assert.equal(doc.thirdPartyUsd, 6);

  // Sweep before 7-day window expires keeps Alice blocked
  t = Date.parse('2026-12-14T15:00:00Z');
  assert.equal((await app.sweep()).released, 0);
  assert.ok(f.members.has('alice@example.edu'));

  // Once the floating 7-day window rolls over (2026-12-14T16:00:00Z + 5m), sweep auto-releases Alice!
  t = Date.parse('2026-12-14T16:05:00Z');
  assert.notEqual(formatBillingWeekKey(Date.parse('2026-12-10T18:00:00Z'), 'America/Los_Angeles', anchorSec), formatBillingWeekKey(t, 'America/Los_Angeles', anchorSec));
  const swAfter = await app.sweep();
  assert.equal(swAfter.released, 1);
  assert.equal(f.members.size, 0);
  assert.equal(doc.state, 'ok');

  // fetchRatev2WindowAnchor picks dominant active bucket and ignores expired buckets
  const nowTestMs = Date.parse('2026-12-17T21:00:00Z');
  const expiredStart = Math.floor(Date.parse('2026-12-09T20:00:00Z') / 1000);
  const activeStart = Math.floor(Date.parse('2026-12-14T16:37:14Z') / 1000);
  const anchor = await fetchRatev2WindowAnchor('demo-project', nowTestMs, async () => ({
    ok: true,
    status: 200,
    json: {
      timeSeries: [
        { metric: { labels: { window_start_time: String(expiredStart) } }, points: [{ value: { int64Value: '9999999' } }] },
        { metric: { labels: { window_start_time: String(activeStart) } }, points: [{ value: { int64Value: '850609' } }] },
      ],
    },
  }));
  assert.equal(anchor.windowStartSec, activeStart);
  assert.equal(anchor.windowResetAt, '2026-12-21T16:37:14.000Z');
});

test('Idea 4: cycle-scoped reset offsets + opt-in POST /admin/unblock (403 disabled, auth/CSRF/Content-Type, group & WIF release, immutable audit_log)', async () => {
  // 1. Disabled by default when ADMIN_EMAILS is unset -> fail-closed 403
  const fOff = fakes();
  const appOff = makeApp({ ...cfg, velocityCapUsd: 0 }, fOff.store, fOff.group, () => T0);
  const srvOff = makeServer(appOff);
  await new Promise((resolve) => srvOff.listen(0, '127.0.0.1', resolve));
  try {
    const rDisabled = await httpReq(
      srvOff.address().port,
      'POST',
      '/admin/unblock',
      {
        'x-goog-authenticated-user-email': 'accounts.google.com:finops@example.edu',
        'x-requested-with': 'agy-finops',
        'content-type': 'application/json',
      },
      { user: 'alice@example.edu' }
    );
    assert.equal(rDisabled.status, 403);
  } finally {
    await new Promise((resolve) => srvOff.close(resolve));
  }

  // 2. Enabled with ADMIN_EMAILS in auto mixed-fleet mode
  const { cfg: adminCfg, errors } = loadConfig({
    ...env,
    MONTHLY_CAP_USD: '10',
    WEEKLY_QUOTA_CAP_USD: '10',
    VELOCITY_CAP_USD: '0',
    ENFORCEMENT_BACKEND: 'auto',
    WIF_POOL_ID: 'state-entra',
    ADMIN_EMAILS: 'finops@example.edu',
  });
  assert.equal(errors.length, 0);

  const f = fakes();
  const deniedPrincipals = new Set();
  const fakeDenyPolicy = {
    async add(p) { deniedPrincipals.add(p); },
    async remove(p) { deniedPrincipals.delete(p); },
    async members() { return [...deniedPrincipals]; },
  };
  let t = T0;
  const app = makeApp(adminCfg, f.store, f.group, () => t, undefined, fakeDenyPolicy);

  const wifUser = 'principal://iam.googleapis.com/locations/global/workforcePools/state-entra/subject/dana@agency.gov';
  await app.handleEntry(entry(12.5, { labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.8-flash' } }));
  await app.handleEntry(entry(14.0, { labels: { user_id: wifUser, model: 'claude-sonnet-5-5', model_provider: 'anthropic' } }));
  assert.ok(f.members.has('alice@example.edu'));
  assert.ok(deniedPrincipals.has(wifUser));

  const srv = makeServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    // Missing IAP header -> 401
    assert.equal((await httpReq(port, 'POST', '/admin/unblock', { 'x-requested-with': 'agy-finops', 'content-type': 'application/json' }, { user: 'alice@example.edu' })).status, 401);
    // Non-admin IAP caller -> 403
    assert.equal(
      (await httpReq(port, 'POST', '/admin/unblock', {
        'x-goog-authenticated-user-email': 'accounts.google.com:alice@example.edu',
        'x-requested-with': 'agy-finops',
        'content-type': 'application/json',
      }, { user: 'alice@example.edu' })).status,
      403
    );
    // Missing CSRF header -> 403
    assert.equal(
      (await httpReq(port, 'POST', '/admin/unblock', {
        'x-goog-authenticated-user-email': 'accounts.google.com:finops@example.edu',
        'content-type': 'application/json',
      }, { user: 'alice@example.edu' })).status,
      403
    );
    // Wrong Content-Type -> 415
    assert.equal(
      (await httpReq(port, 'POST', '/admin/unblock', {
        'x-goog-authenticated-user-email': 'accounts.google.com:finops@example.edu',
        'x-requested-with': 'agy-finops',
        'content-type': 'text/plain',
      }, JSON.stringify({ user: 'alice@example.edu' }))).status,
      415
    );

    // Valid admin unblock for Google user Alice
    const rAlice = await httpReq(
      port,
      'POST',
      '/admin/unblock',
      {
        'x-goog-authenticated-user-email': 'accounts.google.com:FinOps@Example.edu',
        'x-requested-with': 'agy-finops',
        'content-type': 'application/json',
      },
      { user: 'alice@example.edu', reason: 'Approved Q4 burst budget' }
    );
    assert.equal(rAlice.status, 200);
    assert.equal(rAlice.body.ok, true);
    assert.equal(rAlice.body.state, 'ok');
    assert.equal(rAlice.body.historicalUsd, 12.5);
    assert.equal(rAlice.body.resetOffsetMonthlyUsd, 12.5);
    assert.equal(rAlice.body.effectiveMonthlyUsd, 0);
    assert.equal(f.members.has('alice@example.edu'), false, 'Alice removed from Cloud Identity deny group');

    // Immutable audit_log entry written
    const auditDoc = f.docs.get(`audit_log/${rAlice.body.auditId}`);
    assert.ok(auditDoc);
    assert.equal(auditDoc.actor, 'finops@example.edu');
    assert.equal(auditDoc.targetUser, 'alice@example.edu');
    assert.equal(auditDoc.historicalUsd, 12.5);
    assert.equal(auditDoc.reason, 'Approved Q4 burst budget');

    // GET /me shows effectiveMonthlyUsd=0 (0%) while preserving exact historical usd=12.5 & inQuotaUsd=12.5
    const meAlice = await httpGet(port, '/me', { 'x-goog-authenticated-user-email': 'accounts.google.com:alice@example.edu' });
    assert.equal(meAlice.status, 200);
    assert.equal(meAlice.body.usd, 12.5);
    assert.equal(meAlice.body.inQuotaUsd, 12.5);
    assert.equal(meAlice.body.effectiveMonthlyUsd, 0);
    assert.equal(meAlice.body.resetOffsetMonthlyUsd, 12.5);
    assert.equal(meAlice.body.percent, 0);
    assert.equal(meAlice.body.state, 'ok');

    // Alice spends $4 more -> historical usd=16.5, effectiveMonthlyUsd=4.0 -> NOT re-capped yet!
    const rMore = await app.handleEntry(entry(4.0, { labels: { user_id: 'user:alice@example.edu', model: 'gemini-3.8-flash' } }));
    assert.equal(rMore.action, 'none');
    assert.equal(f.members.has('alice@example.edu'), false);
    const docAlice = f.docs.get('usage/2026-12_alice@example.edu');
    assert.equal(docAlice.usd, 16.5);
    assert.equal(docAlice.effectiveMonthlyUsd, 4);

    // Cycle-scoped offset is automatically ignored when next month/week cycle starts
    const nextMonthMeters = computeEffectiveMeters(docAlice, '2027-01', 'w_20270104');
    assert.equal(nextMonthMeters.activeMonthlyOffset, 0);
    assert.equal(nextMonthMeters.activeWeeklyOffset, 0);

    // Valid admin unblock for WIF user Dana -> removes from IAM v2 deny policy & preserves overage/3P spend
    const rDana = await httpReq(
      port,
      'POST',
      '/admin/unblock',
      {
        'x-goog-authenticated-user-email': 'accounts.google.com:finops@example.edu',
        'x-requested-with': 'agy-finops',
        'content-type': 'application/json',
      },
      { user: wifUser, reason: 'WIF top-up approved' }
    );
    assert.equal(rDana.status, 200);
    assert.equal(deniedPrincipals.has(wifUser), false, 'WIF user removed from IAM v2 deny policy');
    const docDana = f.docs.get('usage/2026-12_wif_state-entra_dana@agency.gov');
    assert.equal(docDana.usd, 14);
    assert.equal(docDana.overageUsd, 14);
    assert.equal(docDana.thirdPartyUsd, 14);
    assert.equal(docDana.effectiveMonthlyUsd, 0);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});
