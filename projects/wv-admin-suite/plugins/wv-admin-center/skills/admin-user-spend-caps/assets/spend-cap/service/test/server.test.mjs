import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, parseLogEntry, evaluate, makeApp } from '../server.mjs';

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
      const key = `usage/${u.month}_${u.email}`;
      const d = docs.get(key) || { user: u.email, month: u.month, usd: 0, wtu: 0, tokens: 0, calls: 0, vb: {} };
      d.usd += u.usd; d.wtu += u.wtu; d.tokens += u.tokens; d.calls += 1;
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
  t = Date.parse('2027-01-01T00:05:00Z');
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
