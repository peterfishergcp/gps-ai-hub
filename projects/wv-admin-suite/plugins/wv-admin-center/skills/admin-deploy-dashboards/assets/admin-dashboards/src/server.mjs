/**
 * Browser-Only Admin Dashboards HTTP Server (`src/server.mjs`)
 *
 * Zero-dependency Node.js 22+ Backend-for-Frontend (BFF) for Cloud Run:
 *   - Explicit allowlisted static routes preloaded from `public/` (never root static serving).
 *   - Strict CSP (zero 'unsafe-inline', zero 'unsafe-eval') + security headers.
 *   - Sliding-window rate limiting on `/api/*`.
 *   - Strict HTTP method allowlist (GET, HEAD, POST).
 *   - Same-origin validation when Origin header is present (no wildcard CORS).
 *   - Cloud Run IAP enforces authentication & authorization upstream via
 *     `--no-allow-unauthenticated --iap` and `roles/iap.httpsResourceAccessor`.
 *   - TODO(security): When deployed with a fixed Cloud Run backend audience,
 *     optionally verify the cryptographic `x-goog-iap-jwt-assertion` ES256 JWT
 *     signature in-app in addition to Cloud Run's managed IAP ingress enforcement.
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ID_RE, resolveDefaultProjectId, resolveIdentityToken } from './auth.mjs';
import { fetchLiveProjectDashboards } from './collector.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MAX_POST_BYTES = 4096;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST']);
const ALLOWED_WINDOWS = new Set([7, 30, 90]);
const RESET_SCOPE_MAP = new Map([
  ['both', 'both'],
  ['all', 'both'],
  ['cooldown', 'both'],
  ['monthly', 'monthly'],
  ['weekly', 'weekly'],
]);
const CLOUD_RUN_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.run\.app$/;
const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/;
const WIF_PRINCIPAL_RE =
  /^principal:\/\/iam\.googleapis\.com\/locations\/global\/workforcePools\/[a-z0-9][a-z0-9-]{1,62}\/subject\/[^\s/\\?#]{1,127}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const MAX_UPSTREAM_BYTES = 256 * 1024;

export function validateSpendCapServiceUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL not configured' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL is not a valid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL must use https://' };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL must be a plain Cloud Run origin' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL must use standard HTTPS port 443' };
  }
  if (parsed.pathname && parsed.pathname !== '/') {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL must not contain a sub-path' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!CLOUD_RUN_HOST_RE.test(host)) {
    return { ok: false, origin: '', error: 'SPEND_CAP_SERVICE_URL must target an HTTPS *.run.app Cloud Run host' };
  }
  return { ok: true, origin: `https://${host}`, error: '' };
}

export function parseAdminEmails(raw) {
  const set = new Set();
  for (const part of String(raw || '').split(',')) {
    const email = part.trim().toLowerCase();
    if (email && EMAIL_RE.test(email)) {
      set.add(email);
    }
  }
  return set;
}

export function loadUnblockConfig(env = process.env) {
  const urlCheck = validateSpendCapServiceUrl(env.SPEND_CAP_SERVICE_URL);
  const adminEmails = parseAdminEmails(env.ADMIN_EMAILS);
  const enabled = Boolean(urlCheck.ok && adminEmails.size > 0);
  return {
    enabled,
    serviceOrigin: enabled ? urlCheck.origin : '',
    adminEmails,
  };
}

export function buildUpstreamUnblockHeaders(oidcToken, iapUser, bodyBytes) {
  const headers = {
    Authorization: `Bearer ${oidcToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Requested-With': 'agy-finops',
    'Content-Length': bodyBytes,
  };
  if (iapUser) {
    headers['X-Goog-Authenticated-User-Email'] = `accounts.google.com:${iapUser}`;
  }
  return headers;
}

function forwardSpendCapUnblock(serviceOrigin, oidcToken, payloadObj, { iapUser = '', timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const check = validateSpendCapServiceUrl(serviceOrigin);
    if (!check.ok) {
      reject(new Error('Invalid spend-cap upstream origin'));
      return;
    }
    const targetUrl = new URL('/admin/unblock', check.origin);
    const bodyStr = JSON.stringify(payloadObj);
    const headers = buildUpstreamUnblockHeaders(oidcToken, iapUser, Buffer.byteLength(bodyStr, 'utf-8'));
    const req = https.request(
      {
        hostname: targetUrl.hostname,
        port: 443,
        path: '/admin/unblock',
        method: 'POST',
        headers,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        let overflow = false;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_UPSTREAM_BYTES) {
            overflow = true;
            req.destroy(new Error('Upstream response exceeded maximum byte cap'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (overflow) return;
          const raw = Buffer.concat(chunks).toString('utf-8');
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          resolve({ status: res.statusCode || 0, json });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Spend-cap unblock upstream request timed out')));
    req.on('error', (err) => reject(err));
    req.write(bodyStr, 'utf-8');
    req.end();
  });
}

const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const STATIC_MANIFEST = new Map([
  ['/', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', contentType: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', contentType: 'application/javascript; charset=utf-8' }],
]);

function loadAllowlistedStaticAssets() {
  const assets = new Map();
  const baseWithSep = PUBLIC_DIR + path.sep;
  for (const [route, meta] of STATIC_MANIFEST.entries()) {
    const safeName = path.basename(meta.file);
    const fullPath = path.resolve(PUBLIC_DIR, safeName);
    if (!fullPath.startsWith(baseWithSep)) {
      throw new Error(`Static asset path escaped public boundary: ${safeName}`);
    }
    const content = fs.readFileSync(fullPath);
    assets.set(route, { content, contentType: meta.contentType });
  }
  return assets;
}

function setSecurityHeaders(res, { isApi = false } = {}) {
  res.setHeader('Content-Security-Policy', STRICT_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Cache-Control', isApi ? 'no-store' : 'no-cache');
}

function sendJson(res, statusCode, payload, { isHead = false } = {}) {
  const body = JSON.stringify(payload);
  setSecurityHeaders(res, { isApi: true });
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body, 'utf-8'));
  if (isHead) {
    res.end();
    return;
  }
  res.end(body);
}

function readJsonBody(req, maxBytes = MAX_POST_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON object body required'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('Request stream failed'), { statusCode: 400 })));
  });
}

function extractIapIdentity(req) {
  const raw = String(req.headers['x-goog-authenticated-user-email'] || '').trim();
  if (!raw || raw.includes(',') || /[\x00-\x1f\x7f\s]/.test(raw)) return '';
  const cleaned = raw.replace(/^(?:accounts|sts)\.google\.com:/i, '').trim().toLowerCase();
  if (!EMAIL_RE.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function maskEmailForUi(email) {
  if (!email) return '';
  const at = email.indexOf('@');
  if (at <= 1) return '***' + email.slice(Math.max(0, at));
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const shown = local.length <= 3 ? local[0] : local.slice(0, 2);
  return `${shown}***${domain}`;
}

function isSameOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = String(req.headers.host || '').trim();
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host && (parsed.protocol === 'https:' || parsed.protocol === 'http:');
  } catch {
    return false;
  }
}

export function createRateLimiter({ windowMs = RATE_LIMIT_WINDOW_MS, maxRequests = RATE_LIMIT_MAX_REQUESTS } = {}) {
  const buckets = new Map();
  return function checkLimit(key, nowMs = Date.now()) {
    const cleanKey = String(key || 'anonymous').slice(0, 128);
    let timestamps = buckets.get(cleanKey) || [];
    timestamps = timestamps.filter((t) => nowMs - t < windowMs);
    if (timestamps.length >= maxRequests) {
      buckets.set(cleanKey, timestamps);
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - timestamps[0])) / 1000));
      return { allowed: false, retryAfterSec };
    }
    timestamps.push(nowMs);
    buckets.set(cleanKey, timestamps);
    // Keep memory bounded if many distinct keys appear
    if (buckets.size > 2000) {
      for (const [k, list] of buckets.entries()) {
        if (!list.length || nowMs - list[list.length - 1] >= windowMs) {
          buckets.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  };
}

export function createAppServer({
  collector = fetchLiveProjectDashboards,
  defaultProjectResolver = resolveDefaultProjectId,
  identityTokenResolver = resolveIdentityToken,
  unblockForwarder = forwardSpendCapUnblock,
  unblockConfig = null,
  env = process.env,
  rateLimiter = createRateLimiter(),
  staticAssets = null,
} = {}) {
  const assets = staticAssets || loadAllowlistedStaticAssets();
  const resolvedUnblock = unblockConfig || loadUnblockConfig(env);

  return http.createServer(async (req, res) => {
    const method = String(req.method || 'GET').toUpperCase();
    const isHead = method === 'HEAD';

    if (!ALLOWED_METHODS.has(method)) {
      res.setHeader('Allow', 'GET, HEAD, POST');
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { ok: false, error: 'Malformed request URL' }, { isHead });
      return;
    }

    const pathname = urlObj.pathname;

    // 1. Health endpoints (/healthz for container probes, /api/health for .run.app where GFE reserves /healthz)
    if ((pathname === '/healthz' || pathname === '/api/health') && (method === 'GET' || method === 'HEAD')) {
      sendJson(
        res,
        200,
        {
          ok: true,
          status: 'healthy',
          runtime: process.env.K_SERVICE ? 'cloud-run' : 'local',
        },
        { isHead }
      );
      return;
    }

    // 2. Explicit allowlisted static routes only
    if ((method === 'GET' || method === 'HEAD') && assets.has(pathname)) {
      const asset = assets.get(pathname);
      setSecurityHeaders(res, { isApi: false });
      res.statusCode = 200;
      res.setHeader('Content-Type', asset.contentType);
      res.setHeader('Content-Length', asset.content.length);
      if (isHead) {
        res.end();
        return;
      }
      res.end(asset.content);
      return;
    }

    // 3. API routes: enforce same-origin and sliding-window rate limits
    if (pathname.startsWith('/api/')) {
      if (!isSameOriginAllowed(req)) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin request denied' }, { isHead });
        return;
      }

      const iapUser = extractIapIdentity(req);
      const clientKey = iapUser || String(req.socket?.remoteAddress || 'local');
      const limitCheck = rateLimiter(clientKey);
      if (!limitCheck.allowed) {
        res.setHeader('Retry-After', String(limitCheck.retryAfterSec));
        sendJson(res, 429, { ok: false, error: 'Rate limit exceeded. Please retry shortly.' }, { isHead });
        return;
      }

      if (pathname === '/api/config' && (method === 'GET' || method === 'HEAD')) {
        const defaultProjectId = await defaultProjectResolver();
        const callerIsAdmin = Boolean(resolvedUnblock.enabled && iapUser && resolvedUnblock.adminEmails.has(iapUser));
        sendJson(
          res,
          200,
          {
            ok: true,
            defaultProjectId: defaultProjectId || '',
            defaultRegion: String(env.DEFAULT_REGION || 'us-central1'),
            runtime: env.K_SERVICE ? 'cloud-run' : 'local',
            iapAuthenticated: Boolean(iapUser),
            userBadge: iapUser ? maskEmailForUi(iapUser) : '',
            unblockEnabled: Boolean(resolvedUnblock.enabled),
            callerIsAdmin,
            privacyNotice: "Metadata-only logging (no prompts, code or responses; includes each user's email)",
          },
          { isHead }
        );
        return;
      }

      if (pathname === '/api/spend-caps/unblock') {
        if (method !== 'POST') {
          res.setHeader('Allow', 'POST');
          sendJson(res, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        // Strictly opt-in & fail-closed unless both SPEND_CAP_SERVICE_URL and ADMIN_EMAILS are configured
        if (!resolvedUnblock.enabled) {
          sendJson(res, 403, {
            ok: false,
            error: 'Read-only mode: set SPEND_CAP_SERVICE_URL and ADMIN_EMAILS to enable 1-click Unblock.',
          });
          return;
        }
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        if (!contentType.startsWith('application/json')) {
          sendJson(res, 415, { ok: false, error: 'Content-Type application/json is required' });
          return;
        }
        if (String(req.headers['x-requested-with'] || '') !== 'agy-finops') {
          sendJson(res, 403, { ok: false, error: 'Missing required CSRF header (X-Requested-With: agy-finops)' });
          return;
        }
        if (!iapUser || !resolvedUnblock.adminEmails.has(iapUser)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden: authenticated IAP user is not in ADMIN_EMAILS' });
          return;
        }

        let body;
        try {
          body = await readJsonBody(req, MAX_POST_BYTES);
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message || 'Invalid request body' });
          return;
        }

        const rawUser = String(body.user || '').trim();
        const isEmail = EMAIL_RE.test(rawUser.toLowerCase());
        const isWif = WIF_PRINCIPAL_RE.test(rawUser);
        if (!isEmail && !isWif) {
          sendJson(res, 400, { ok: false, error: 'Valid user email or WIF principal is required' });
          return;
        }
        const targetUser = isEmail ? rawUser.toLowerCase() : rawUser;
        const month = body.month ? String(body.month).trim() : '';
        if (month && !MONTH_RE.test(month)) {
          sendJson(res, 400, { ok: false, error: 'Optional month must match YYYY-MM' });
          return;
        }
        const rawScope = String(body.resetScope ?? body.scope ?? 'both').trim().toLowerCase();
        const resetScope = RESET_SCOPE_MAP.get(rawScope) || '';
        if (!resetScope) {
          sendJson(res, 400, { ok: false, error: 'Invalid resetScope (expected both, monthly, or weekly)' });
          return;
        }
        const reason = String(body.reason || 'Admin dashboard 1-click unblock & cycle reset')
          .replace(/[\x00-\x1f\x7f]+/g, ' ')
          .trim()
          .slice(0, 200);

        let oidcToken;
        try {
          oidcToken = await identityTokenResolver(resolvedUnblock.serviceOrigin);
        } catch {
          sendJson(res, 503, { ok: false, error: 'Unable to mint Cloud Run OIDC identity token for spend-cap service' });
          return;
        }

        try {
          const upstreamPayload = {
            user: targetUser,
            reason,
            resetScope,
          };
          const upstream = await unblockForwarder(resolvedUnblock.serviceOrigin, oidcToken, upstreamPayload, {
            iapUser,
          });
          if (upstream.status >= 200 && upstream.status < 300) {
            sendJson(res, 200, {
              ok: true,
              user: targetUser,
              resetScope,
              result: upstream.json || { status: 'unblocked' },
            });
            return;
          }
          const upErr = (upstream.json && upstream.json.error) || `Spend-cap service returned HTTP ${upstream.status}`;
          const mappedStatus = upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502;
          sendJson(res, mappedStatus, { ok: false, error: String(upErr).slice(0, 180) });
        } catch {
          sendJson(res, 502, { ok: false, error: 'Failed to contact spend-cap service' });
        }
        return;
      }

      if (pathname === '/api/dashboards/live' && (method === 'GET' || method === 'HEAD' || method === 'POST')) {
        let requestedProject = '';
        let requestedWindow = 30;

        if (method === 'POST') {
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          if (!contentType.startsWith('application/json')) {
            sendJson(res, 415, { ok: false, error: 'Content-Type application/json is required' });
            return;
          }
          // Custom header check mitigates cross-site POST attempts when behind cookie-based IAP
          if (String(req.headers['x-requested-with'] || '') !== 'AdminDashboardsUI') {
            sendJson(res, 403, { ok: false, error: 'Missing required X-Requested-With header' });
            return;
          }
          let body;
          try {
            body = await readJsonBody(req, MAX_POST_BYTES);
          } catch (err) {
            sendJson(res, err.statusCode || 400, { ok: false, error: err.message || 'Invalid request body' });
            return;
          }
          requestedProject = String(body.projectId || '').trim();
          requestedWindow = Number(body.windowDays || 30);
        } else {
          requestedProject = String(urlObj.searchParams.get('projectId') || '').trim();
          requestedWindow = Number(urlObj.searchParams.get('windowDays') || 30);
        }

        if (!requestedProject) {
          requestedProject = await defaultProjectResolver();
        }
        if (!PROJECT_ID_RE.test(requestedProject)) {
          sendJson(
            res,
            400,
            {
              ok: false,
              error: 'Invalid GCP Project ID. Expected 6-30 lowercase letters, digits, or hyphens starting with a letter.',
            },
            { isHead }
          );
          return;
        }
        const safeWindow = ALLOWED_WINDOWS.has(requestedWindow) ? requestedWindow : 30;

        try {
          const result = await collector(requestedProject, safeWindow);
          const status = result && result.status ? Number(result.status) : (result && result.ok ? 200 : 500);
          sendJson(res, status, result, { isHead });
        } catch {
          sendJson(res, 500, { ok: false, error: 'Failed to collect live telemetry snapshot.' }, { isHead });
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: 'API endpoint not found' }, { isHead });
      return;
    }

    // 4. All other paths return generic 404 (prevents directory/file probing)
    sendJson(res, 404, { ok: false, error: 'Not found' }, { isHead });
  });
}

function isDirectMain() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === __filename;
}

if (isDirectMain()) {
  const port = Number(process.env.PORT) || 8080;
  // Bind strictly to 127.0.0.1 locally; Cloud Run requires listening on 0.0.0.0:$PORT when K_SERVICE is set.
  const host = process.env.HOST || (process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');
  const server = createAppServer();

  server.listen(port, host, () => {
    console.info(JSON.stringify({ event: 'server_started', host, port, runtime: process.env.K_SERVICE ? 'cloud-run' : 'local' }));
  });

  const shutdown = (signal) => {
    console.info(JSON.stringify({ event: 'server_stopping', signal }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
