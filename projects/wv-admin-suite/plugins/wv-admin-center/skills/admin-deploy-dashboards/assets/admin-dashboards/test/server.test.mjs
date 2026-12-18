import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildUpstreamUnblockHeaders,
  createAppServer,
  createRateLimiter,
  loadUnblockConfig,
  validateSpendCapServiceUrl,
} from '../src/server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function requestLocal(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

describe('HTTP Server & Security Controls (src/server.mjs)', () => {
  let server;
  let port;

  before(async () => {
    server = createAppServer({
      defaultProjectResolver: async () => 'sample-project-01',
      rateLimiter: createRateLimiter({ windowMs: 60_000, maxRequests: 100 }),
      collector: async (projectId, windowDays) => ({
        ok: true,
        status: 200,
        projectId,
        windowDays,
        snapshot: { projectId, windowDays, sampleData: false },
      }),
    });
    // Strictly bind test server to 127.0.0.1 (never 0.0.0.0 in tests)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves /healthz and allowlisted static assets with strict CSP & security headers', async () => {
    const health = await requestLocal(port, '/healthz');
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.text).ok, true);
    assert.equal(health.headers['x-content-type-options'], 'nosniff');
    assert.equal(health.headers['x-frame-options'], 'DENY');
    assert.equal(health.headers['cache-control'], 'no-store');
    assert.doesNotMatch(health.headers['content-security-policy'], /unsafe-inline|unsafe-eval/);

    const apiHealth = await requestLocal(port, '/api/health');
    assert.equal(apiHealth.status, 200);
    assert.equal(JSON.parse(apiHealth.text).ok, true);

    const html = await requestLocal(port, '/');
    assert.equal(html.status, 200);
    assert.match(html.headers['content-type'], /text\/html/);
    assert.match(html.text, /Cloud Admin Dashboards/);

    const js = await requestLocal(port, '/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /application\/javascript/);

    const css = await requestLocal(port, '/styles.css');
    assert.equal(css.status, 200);
    assert.match(css.headers['content-type'], /text\/css/);
  });

  it('blocks directory traversal, source file probing, disallowed HTTP methods, and cross-origin requests', async () => {
    for (const p of ['/package.json', '/../package.json', '/src/server.mjs', '/Dockerfile', '/.env']) {
      const res = await requestLocal(port, p);
      assert.equal(res.status, 404, `Expected 404 for ${p}`);
    }

    for (const method of ['DELETE', 'PUT', 'PATCH', 'TRACE']) {
      const res = await requestLocal(port, '/api/config', { method });
      assert.equal(res.status, 405, `Expected 405 for ${method}`);
    }

    const crossOrigin = await requestLocal(port, '/api/config', {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(crossOrigin.status, 403);
  });

  it('enforces X-Requested-With on POST, validates projectId, and masks IAP email badge', async () => {
    const cfg = await requestLocal(port, '/api/config', {
      headers: { 'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov' },
    });
    assert.equal(cfg.status, 200);
    const cfgJson = JSON.parse(cfg.text);
    assert.equal(cfgJson.defaultProjectId, 'sample-project-01');
    assert.equal(cfgJson.iapAuthenticated, true);
    assert.equal(cfgJson.userBadge, 'ad***@example.gov');
    assert.equal(cfgJson.unblockEnabled, false);
    assert.equal(cfgJson.callerIsAdmin, false);

    // Default read-only mode: /api/spend-caps/unblock MUST fail closed with 403
    const blockedUnblock = await requestLocal(port, '/api/spend-caps/unblock', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'agy-finops',
        'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
      },
      body: JSON.stringify({ user: 'capped@example.gov', month: '2026-12', scope: 'monthly' }),
    });
    assert.equal(blockedUnblock.status, 403);
    assert.match(JSON.parse(blockedUnblock.text).error, /Read-only mode/i);

    const noCsrfHeader = await requestLocal(port, '/api/dashboards/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'sample-project-01', windowDays: 30 }),
    });
    assert.equal(noCsrfHeader.status, 403);

    const validPost = await requestLocal(port, '/api/dashboards/live', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'AdminDashboardsUI',
      },
      body: JSON.stringify({ projectId: 'sample-project-01', windowDays: 7 }),
    });
    assert.equal(validPost.status, 200);
    assert.equal(JSON.parse(validPost.text).windowDays, 7);

    const badProj = await requestLocal(port, '/api/dashboards/live?projectId=INVALID!');
    assert.equal(badProj.status, 400);
  });

  it('enforces sliding-window rate limits (429)', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2 });
    assert.equal(limiter('user-a', 1000).allowed, true);
    assert.equal(limiter('user-a', 1100).allowed, true);
    const third = limiter('user-a', 1200);
    assert.equal(third.allowed, false);
    assert.ok(third.retryAfterSec >= 1);
  });

  it('contains zero unsafe DOM sinks, zero inline styles, and accurate metadata-only logging wording in app files', () => {
    const filesToCheck = [
      path.join(ROOT_DIR, 'src', 'auth.mjs'),
      path.join(ROOT_DIR, 'src', 'collector.mjs'),
      path.join(ROOT_DIR, 'src', 'server.mjs'),
      path.join(ROOT_DIR, 'public', 'index.html'),
      path.join(ROOT_DIR, 'public', 'app.js'),
      path.join(ROOT_DIR, 'public', 'styles.css'),
    ];
    const forbidden = [
      new RegExp('inner' + 'HTML'),
      new RegExp('outer' + 'HTML'),
      new RegExp('insertAdjacent' + 'HTML'),
      new RegExp('document\\.' + 'write\\s*\\('),
      /\beval\s*\(/,
      /new\s+Function\s*\(/,
      new RegExp('Zero-' + 'PII', 'i'),
      /shell\s*:\s*true/,
      /localStorage/,
      /sessionStorage/,
    ];
    for (const file of filesToCheck) {
      const content = fs.readFileSync(file, 'utf-8');
      for (const re of forbidden) {
        assert.doesNotMatch(content, re, `Forbidden pattern ${re} found in ${path.basename(file)}`);
      }
    }
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public', 'index.html'), 'utf-8');
    assert.doesNotMatch(html, /\sstyle\s*=/i, 'Inline style attribute found in index.html');
    const appJs = fs.readFileSync(path.join(ROOT_DIR, 'public', 'app.js'), 'utf-8');
    assert.doesNotMatch(appJs, /\b(?:alert|confirm|prompt)\s*\(/, 'Native blocking dialog found in app.js');
  });

  it('enforces SSRF URL validation and opt-in IAP/CSRF/Origin guards on POST /api/spend-caps/unblock', async () => {
    assert.equal(validateSpendCapServiceUrl('https://agy-spend-cap-abc123-uc.a.run.app').ok, true);
    assert.equal(validateSpendCapServiceUrl('https://agy-spend-cap-abc123-uc.a.run.app/').origin, 'https://agy-spend-cap-abc123-uc.a.run.app');
    for (const bad of [
      '',
      'http://agy-spend-cap-abc-uc.a.run.app',
      'https://169.254.169.254',
      'https://metadata.google.internal',
      'https://evil.example.com',
      'https://run.app.evil.com',
      'https://agy-spend-cap.run.app/admin/evil',
      'https://user:pass@agy-spend-cap.run.app',
      'https://agy-spend-cap.run.app:8443',
    ]) {
      assert.equal(validateSpendCapServiceUrl(bad).ok, false, `Expected SSRF URL rejection for ${bad}`);
    }

    // Fail-closed when only one of the two env vars is set
    assert.equal(loadUnblockConfig({ SPEND_CAP_SERVICE_URL: 'https://svc-1.run.app' }).enabled, false);
    assert.equal(loadUnblockConfig({ ADMIN_EMAILS: 'admin@example.gov' }).enabled, false);
    assert.equal(loadUnblockConfig({ SPEND_CAP_SERVICE_URL: 'https://evil.com', ADMIN_EMAILS: 'admin@example.gov' }).enabled, false);

    let forwardedCall = null;
    let mintedAudience = '';
    const optInServer = createAppServer({
      defaultProjectResolver: async () => 'sample-project-01',
      env: {
        SPEND_CAP_SERVICE_URL: 'https://agy-spend-cap-test-uc.a.run.app',
        ADMIN_EMAILS: 'admin@example.gov, ops@example.gov',
      },
      identityTokenResolver: async (aud) => {
        mintedAudience = aud;
        return 'eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.sig';
      },
      unblockForwarder: async (origin, token, payload, opts) => {
        forwardedCall = { origin, token, payload, opts };
        return { status: 200, json: { ok: true, state: 'ok', resetOffsetMonthlyUsd: 25 } };
      },
    });
    await new Promise((resolve) => optInServer.listen(0, '127.0.0.1', resolve));
    const optPort = optInServer.address().port;

    try {
      // Config reports unblockEnabled=true without leaking URL or ADMIN_EMAILS
      const cfg = await requestLocal(optPort, '/api/config', {
        headers: { 'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov' },
      });
      const cfgBody = JSON.parse(cfg.text);
      assert.equal(cfgBody.unblockEnabled, true);
      assert.equal(cfgBody.callerIsAdmin, true);
      assert.doesNotMatch(cfg.text, /agy-spend-cap-test/);

      // Reject missing/wrong CSRF header
      const badCsrf = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'AdminDashboardsUI',
          'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
        },
        body: JSON.stringify({ user: 'capped@example.gov', month: '2026-12' }),
      });
      assert.equal(badCsrf.status, 403);

      // Reject non-admin IAP caller
      const nonAdmin = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'agy-finops',
          'x-goog-authenticated-user-email': 'accounts.google.com:viewer@example.gov',
        },
        body: JSON.stringify({ user: 'capped@example.gov', month: '2026-12' }),
      });
      assert.equal(nonAdmin.status, 403);

      // Reject cross-origin Origin
      const crossOrigin = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          Origin: 'https://attacker.example.com',
          'Content-Type': 'application/json',
          'X-Requested-With': 'agy-finops',
          'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
        },
        body: JSON.stringify({ user: 'capped@example.gov', month: '2026-12' }),
      });
      assert.equal(crossOrigin.status, 403);

      // Reject non-JSON Content-Type
      const badCt = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          'X-Requested-With': 'agy-finops',
          'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
        },
        body: '{}',
      });
      assert.equal(badCt.status, 415);

      // Succeed for valid IAP admin with agy-finops CSRF header and aligned Spend-Cap v2 resetScope contract
      const okRes = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          Origin: `http://127.0.0.1:${optPort}`,
          Host: `127.0.0.1:${optPort}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'agy-finops',
          'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
        },
        body: JSON.stringify({ user: 'Capped@Example.Gov', resetScope: 'monthly', reason: 'Ticket #42' }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(mintedAudience, 'https://agy-spend-cap-test-uc.a.run.app');
      assert.equal(forwardedCall.origin, 'https://agy-spend-cap-test-uc.a.run.app');
      assert.equal(forwardedCall.payload.user, 'capped@example.gov');
      assert.equal(forwardedCall.payload.resetScope, 'monthly');
      assert.equal(forwardedCall.payload.reason, 'Ticket #42');
      assert.equal(forwardedCall.opts.iapUser, 'admin@example.gov');

      // Legacy scope alias ('cooldown') maps cleanly to canonical resetScope 'both'
      const aliasRes = await requestLocal(optPort, '/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          Origin: `http://127.0.0.1:${optPort}`,
          Host: `127.0.0.1:${optPort}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'agy-finops',
          'x-goog-authenticated-user-email': 'accounts.google.com:admin@example.gov',
        },
        body: JSON.stringify({ user: 'Capped@Example.Gov', scope: 'cooldown', reason: 'Burst cleared' }),
      });
      assert.equal(aliasRes.status, 200);
      assert.equal(forwardedCall.payload.resetScope, 'both');

      // Verify upstream headers include OIDC token, agy-finops CSRF header, and verified IAP caller identity
      const upHeaders = buildUpstreamUnblockHeaders('oidc-token-123', 'admin@example.gov', 64);
      assert.equal(upHeaders.Authorization, 'Bearer oidc-token-123');
      assert.equal(upHeaders['X-Requested-With'], 'agy-finops');
      assert.equal(upHeaders['X-Goog-Authenticated-User-Email'], 'accounts.google.com:admin@example.gov');
      assert.equal(upHeaders['Content-Type'], 'application/json');
    } finally {
      await new Promise((resolve) => optInServer.close(resolve));
    }
  });
});
