/**
 * Keyless Read-Only Live GCP REST Dashboards Collector (`gcp_live_dashboards.mjs`)
 *
 * Queries GCP control-plane & telemetry REST APIs directly from the admin workstation
 * session using:
 *   1) Optional env token override,
 *   2) Local `gcloud auth print-access-token` (Windows `gcloud.exe` / bundled Python / `gcloud.cmd` safe),
 *   3) Local ADC (`application_default_credentials.json`) refresh over HTTPS (with Corp Root CA + HTTPS_PROXY),
 *   4) Local `gcloud auth application-default print-access-token` fallback.
 *
 * Security invariants:
 *   - Zero static service-account JSON keys or hardcoded OAuth credentials.
 *   - Zero shell interpolation (`shell: false` strictly enforced on all execFile calls).
 *   - Strictly TLS >= 1.2 (`rejectUnauthorized: true`) with custom Corporate Root CA trust
 *     (`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `~/.gemini/config/.corp-ca.pem`, `C:\ProgramData\Google\corp-ca.pem`)
 *     and `HTTPS_PROXY` / `NO_PROXY` CONNECT tunneling.
 *   - Tokens kept strictly in Node process memory (never written to disk, localStorage, or DOM).
 *   - Parameterized BigQuery REST queries with `maximumBytesBilled: 1073741824` (1 GB cap).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET_ID_RE = /^[a-zA-Z0-9_]{1,1024}$/;
const BILLING_ACCOUNT_RE = /^billingAccounts\/[A-Za-z0-9-]+$/;
const SAFE_GCLOUD_ARG_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_AUTH_BYTES = 256 * 1024;
const MAX_CA_BYTES = 512 * 1024;
const MAX_API_BYTES = 4 * 1024 * 1024;
const BQ_MAX_BYTES_BILLED = 1073741824;

let cachedAccessToken = null; // { token: string, expiresAt: number, source: string }

function stripBom(str) {
  return typeof str === 'string' ? str.replace(/^\uFEFF/, '') : '';
}

function lstatSafe(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

export function isTlsCertErrorMessage(msg) {
  const s = String(msg || '');
  return /(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID|unable to get local issuer certificate|self-signed certificate|certificate has expired|unable to verify the first certificate)/i.test(
    s
  );
}

export function getCorpCaCandidatePaths() {
  const raw = [
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    process.env.CURL_CA_BUNDLE,
    path.join(os.homedir(), '.gemini', 'config', '.corp-ca.pem'),
    'C:\\ProgramData\\Google\\corp-ca.pem',
  ];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const resolved = trimmed.startsWith('C:\\') && process.platform !== 'win32' ? trimmed : path.resolve(trimmed);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  }
  return out;
}

export function loadCorpCaRoots(candidatePaths = getCorpCaCandidatePaths()) {
  const extraPems = [];
  const loadedFiles = [];
  const rejectedFiles = [];
  const certBlockRe = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

  for (const fp of candidatePaths) {
    const st = lstatSafe(fp);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      rejectedFiles.push({ path: fp, reason: 'symlink rejected' });
      continue;
    }
    if (!st.isFile()) {
      rejectedFiles.push({ path: fp, reason: 'not a regular file' });
      continue;
    }
    if (st.size <= 0 || st.size > MAX_CA_BYTES) {
      rejectedFiles.push({ path: fp, reason: `size ${st.size} exceeds cap (${MAX_CA_BYTES} bytes)` });
      continue;
    }
    try {
      const rawPem = stripBom(fs.readFileSync(fp, 'utf-8'));
      const blocks = rawPem.match(certBlockRe) || [];
      if (blocks.length === 0) {
        rejectedFiles.push({ path: fp, reason: 'no PEM certificate blocks found' });
        continue;
      }
      extraPems.push(...blocks);
      loadedFiles.push({ path: fp, certs: blocks.length });
    } catch (err) {
      rejectedFiles.push({ path: fp, reason: (err && err.message) || 'read failed' });
    }
  }

  const baseRoots = Array.isArray(tls.rootCertificates) ? tls.rootCertificates : [];
  const ca = extraPems.length > 0 ? [...baseRoots, ...extraPems] : undefined;
  return { ca, loadedFiles, rejectedFiles, extraCertCount: extraPems.length };
}

export function getCombinedHttpsCa() {
  return loadCorpCaRoots().ca;
}

export function getCorpCaInfo() {
  const info = loadCorpCaRoots();
  return {
    loadedFiles: info.loadedFiles,
    rejectedFiles: info.rejectedFiles,
    extraCertCount: info.extraCertCount,
  };
}

export function resolveWindowsGcloudInvocation(args, { env = process.env, statFn = lstatSafe } = {}) {
  const pathEntries = String(env.PATH || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const sdkBins = [];
  if (env.USERPROFILE) sdkBins.push(path.win32.join(env.USERPROFILE, 'g', 'google-cloud-sdk', 'bin'));
  if (env.LOCALAPPDATA) sdkBins.push(path.win32.join(env.LOCALAPPDATA, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));
  if (env.ProgramFiles) sdkBins.push(path.win32.join(env.ProgramFiles, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));
  if (env['ProgramFiles(x86)']) sdkBins.push(path.win32.join(env['ProgramFiles(x86)'], 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));

  const searchDirs = Array.from(new Set([...pathEntries, ...sdkBins]));

  // 1. Prefer direct .exe executable (zero cmd.exe wrapper)
  for (const dir of searchDirs) {
    const exe = path.win32.join(dir, 'gcloud.exe');
    const st = statFn(exe);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      return { cmd: exe, cmdArgs: args, via: 'gcloud.exe', resolvedPath: exe };
    }
  }

  // 2. Prefer Cloud SDK bundled Python + lib/gcloud.py (avoids cmd.exe batch parsing & CVE-2024-27980 EINVAL)
  for (const dir of searchDirs) {
    const sdkRoot = path.win32.dirname(dir);
    const gcloudPy = path.win32.join(sdkRoot, 'lib', 'gcloud.py');
    const pyExe = env.CLOUDSDK_PYTHON && env.CLOUDSDK_PYTHON.trim()
      ? env.CLOUDSDK_PYTHON.trim()
      : path.win32.join(sdkRoot, 'platform', 'bundledpython', 'python.exe');
    const pySt = statFn(pyExe);
    const gSt = statFn(gcloudPy);
    if (pySt && pySt.isFile() && !pySt.isSymbolicLink() && gSt && gSt.isFile() && !gSt.isSymbolicLink()) {
      return { cmd: pyExe, cmdArgs: [gcloudPy, ...args], via: 'bundled-python', resolvedPath: pyExe };
    }
  }

  // 3. Fallback: invoke gcloud.cmd explicitly via ComSpec (shell remains false, literal allowlisted args only)
  for (const dir of searchDirs) {
    const cmdFile = path.win32.join(dir, 'gcloud.cmd');
    const st = statFn(cmdFile);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      const comSpec = env.ComSpec && env.ComSpec.trim() ? env.ComSpec.trim() : 'cmd.exe';
      return { cmd: comSpec, cmdArgs: ['/d', '/s', '/c', cmdFile, ...args], via: 'cmd-wrapper', resolvedPath: cmdFile };
    }
  }

  return null;
}

function runGcloudSafe(args, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (!Array.isArray(args) || args.length === 0 || !args.every((a) => typeof a === 'string' && SAFE_GCLOUD_ARG_RE.test(a))) {
      resolve({ stdout: '', error: 'Invalid gcloud arguments' });
      return;
    }

    let execCmd = 'gcloud';
    let execArgs = args;
    const extraEnv = { ...process.env };
    const execOpts = { shell: false, timeout: timeoutMs, maxBuffer: 256 * 1024, env: extraEnv };

    if (process.platform === 'win32') {
      const resolved = resolveWindowsGcloudInvocation(args);
      if (!resolved) {
        resolve({ stdout: '', error: 'gcloud CLI not found on Windows PATH or Cloud SDK install directories' });
        return;
      }
      execCmd = resolved.cmd;
      execArgs = resolved.cmdArgs;
      execOpts.windowsHide = true;
    } else if (!process.env.PATH || !process.env.PATH.trim()) {
      resolve({ stdout: '', error: 'PATH is empty; gcloud CLI unavailable' });
      return;
    }

    try {
      execFile(execCmd, execArgs, execOpts, (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || err.message || 'gcloud invocation failed').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
          resolve({ stdout: '', error: detail });
          return;
        }
        const out = String(stdout || '').trim();
        resolve({ stdout: out, error: out ? '' : 'gcloud returned empty output' });
      });
    } catch (err) {
      resolve({ stdout: '', error: String((err && err.message) || 'gcloud spawn error').slice(0, 180) });
    }
  });
}

function getGcloudConfigDirs() {
  const dirs = [];
  if (process.env.CLOUDSDK_CONFIG && process.env.CLOUDSDK_CONFIG.trim()) {
    dirs.push(path.resolve(process.env.CLOUDSDK_CONFIG.trim()));
  }
  if (process.platform === 'win32' && process.env.APPDATA && process.env.APPDATA.trim()) {
    dirs.push(path.join(process.env.APPDATA.trim(), 'gcloud'));
  }
  dirs.push(path.join(os.homedir(), '.config', 'gcloud'));
  return dirs;
}

function readAdcJsonSafe() {
  const candidates = [];
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()) {
    candidates.push(path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()));
  }
  for (const dir of getGcloudConfigDirs()) {
    candidates.push(path.join(dir, 'application_default_credentials.json'));
  }
  for (const cand of candidates) {
    const st = lstatSafe(cand);
    if (st && st.isFile() && !st.isSymbolicLink() && st.size > 0 && st.size <= MAX_AUTH_BYTES) {
      try {
        const parsed = JSON.parse(stripBom(fs.readFileSync(cand, 'utf-8')));
        if (parsed && typeof parsed === 'object') return { path: cand, data: parsed };
      } catch (err) {
        return { path: cand, data: null, parseError: (err && err.message) || 'Invalid JSON' };
      }
    }
  }
  return { path: '', data: null };
}

export function isNoProxyBypassed(targetHostname, noProxyEnv = '') {
  const host = String(targetHostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  const entries = String(noProxyEnv || '')
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const rawEntry of entries) {
    if (rawEntry === '*') return true;
    const entryHost = rawEntry.replace(/:\d+$/, '').replace(/^\.+/, '');
    if (!entryHost) continue;
    if (host === entryHost || host.endsWith('.' + entryHost)) return true;
  }
  return false;
}

export function resolveProxyForUrl(urlStr, env = process.env) {
  let target;
  try {
    target = new URL(urlStr);
  } catch {
    return null;
  }
  const noProxy = env.NO_PROXY || env.no_proxy || '';
  if (isNoProxyBypassed(target.hostname, noProxy)) return null;

  const rawProxy = String(env.HTTPS_PROXY || env.https_proxy || '').trim();
  if (!rawProxy) return null;
  let proxyUrl;
  try {
    proxyUrl = new URL(rawProxy.includes('://') ? rawProxy : `http://${rawProxy}`);
  } catch {
    return null;
  }
  if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') return null;
  const port = proxyUrl.port ? Number(proxyUrl.port) : (proxyUrl.protocol === 'https:' ? 443 : 8080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  let authHeader = '';
  if (proxyUrl.username || proxyUrl.password) {
    const user = decodeURIComponent(proxyUrl.username || '');
    const pass = decodeURIComponent(proxyUrl.password || '');
    authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf-8').toString('base64');
  }
  return {
    protocol: proxyUrl.protocol,
    hostname: proxyUrl.hostname,
    port,
    authHeader,
  };
}

function readHttpsResponseStream(req, res, { maxBytes, resolve }) {
  const chunks = [];
  let size = 0;
  let overflow = false;
  res.on('data', (chunk) => {
    size += chunk.length;
    if (size > maxBytes) {
      overflow = true;
      req.destroy(new Error('Response exceeded maximum byte cap'));
      return;
    }
    chunks.push(chunk);
  });
  res.on('end', () => {
    if (overflow) return;
    const rawText = Buffer.concat(chunks).toString('utf-8');
    let json = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {}
    resolve({
      status: res.statusCode || 0,
      headers: res.headers || {},
      rawText,
      json,
    });
  });
}

export function httpsJsonRequest(urlStr, { method = 'GET', headers = {}, bodyStr = null, timeoutMs = 12000, maxBytes = MAX_API_BYTES, ca = undefined, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(urlStr);
    } catch {
      reject(new Error('Invalid target URL'));
      return;
    }
    if (parsedUrl.protocol !== 'https:') {
      reject(new Error('HTTPS is strictly required'));
      return;
    }
    const targetPort = parsedUrl.port ? Number(parsedUrl.port) : 443;
    const reqHeaders = Object.assign({ Accept: 'application/json' }, headers);
    if (bodyStr !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr, 'utf-8');
    }
    const effectiveCa = ca !== undefined ? ca : getCombinedHttpsCa();
    const proxy = resolveProxyForUrl(urlStr, env);

    if (!proxy) {
      const reqOpts = {
        hostname: parsedUrl.hostname,
        port: targetPort,
        path: parsedUrl.pathname + parsedUrl.search,
        method,
        headers: reqHeaders,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        timeout: timeoutMs,
      };
      if (effectiveCa) reqOpts.ca = effectiveCa;
      const req = https.request(reqOpts, (res) => readHttpsResponseStream(req, res, { maxBytes, resolve }));
      req.on('timeout', () => req.destroy(new Error('HTTPS request timed out')));
      req.on('error', (err) => reject(err));
      if (bodyStr !== null) req.write(bodyStr, 'utf-8');
      req.end();
      return;
    }

    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const proxyHeaders = { Host: `${parsedUrl.hostname}:${targetPort}` };
    if (proxy.authHeader) proxyHeaders['Proxy-Authorization'] = proxy.authHeader;
    const proxyTransport = proxy.protocol === 'https:' ? https : http;
    const proxyReqOpts = {
      hostname: proxy.hostname,
      port: proxy.port,
      method: 'CONNECT',
      path: `${parsedUrl.hostname}:${targetPort}`,
      headers: proxyHeaders,
      timeout: timeoutMs,
    };
    if (proxy.protocol === 'https:') {
      proxyReqOpts.minVersion = 'TLSv1.2';
      proxyReqOpts.rejectUnauthorized = true;
      if (effectiveCa) proxyReqOpts.ca = effectiveCa;
    }
    const proxyReq = proxyTransport.request(proxyReqOpts);
    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('HTTPS_PROXY CONNECT timed out'));
    });
    proxyReq.on('error', (err) => fail(new Error(`HTTPS_PROXY error: ${(err && err.message) || err}`)));
    proxyReq.on('connect', (connectRes, socket) => {
      if (!connectRes || connectRes.statusCode !== 200) {
        try { socket.destroy(); } catch {}
        fail(new Error(`HTTPS_PROXY CONNECT rejected (${connectRes ? connectRes.statusCode : 'no status'})`));
        return;
      }
      if (socket.destroyed || socket.readableEnded) {
        try { socket.destroy(); } catch {}
        fail(new Error('HTTPS_PROXY tunnel closed immediately after CONNECT'));
        return;
      }
      const tlsOpts = {
        socket,
        servername: parsedUrl.hostname,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
      };
      if (effectiveCa) tlsOpts.ca = effectiveCa;
      let tlsHandshook = false;
      const tlsSocket = tls.connect(tlsOpts);
      tlsSocket.setTimeout(timeoutMs, () => {
        if (!tlsHandshook) {
          tlsSocket.destroy(new Error('TLS handshake over HTTPS_PROXY timed out'));
        }
      });
      tlsSocket.once('error', (err) => {
        try { tlsSocket.destroy(); } catch {}
        fail(err);
      });
      tlsSocket.once('close', (hadError) => {
        if (!tlsHandshook) {
          fail(new Error(hadError ? 'TLS handshake failed over HTTPS_PROXY' : 'TLS connection closed before handshake completed'));
        }
      });
      socket.once('close', () => {
        if (!tlsHandshook) {
          fail(new Error('HTTPS_PROXY tunnel closed before TLS handshake completed'));
        }
      });
      tlsSocket.once('secureConnect', () => {
        tlsHandshook = true;
        tlsSocket.setTimeout(0);
        if (!tlsSocket.authorized) {
          const authErr = new Error(tlsSocket.authorizationError || 'TLS certificate verification failed');
          try { tlsSocket.destroy(); } catch {}
          fail(authErr);
          return;
        }
        const innerReq = http.request({
          hostname: parsedUrl.hostname,
          port: targetPort,
          path: parsedUrl.pathname + parsedUrl.search,
          method,
          headers: reqHeaders,
          agent: false,
          createConnection: () => tlsSocket,
          timeout: timeoutMs,
        }, (res) => {
          readHttpsResponseStream(innerReq, res, {
            maxBytes,
            resolve: (val) => {
              if (!settled) {
                settled = true;
                resolve(val);
              }
            },
          });
        });
        innerReq.on('timeout', () => innerReq.destroy(new Error('HTTPS request timed out')));
        innerReq.on('error', (err) => fail(err));
        if (bodyStr !== null) innerReq.write(bodyStr, 'utf-8');
        innerReq.end();
      });
    });
    proxyReq.end();
  });
}

async function refreshAdcAccessToken(adc) {
  const form = new URLSearchParams({
    client_id: String(adc.client_id || ''),
    client_secret: String(adc.client_secret || ''),
    refresh_token: String(adc.refresh_token || ''),
    grant_type: 'refresh_token',
  }).toString();
  const res = await httpsJsonRequest('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    bodyStr: form,
    timeoutMs: 8000,
    maxBytes: MAX_AUTH_BYTES,
  });
  if (res.status < 200 || res.status >= 300 || !res.json || typeof res.json.access_token !== 'string') {
    const oauthErr = res.json && (res.json.error_description || res.json.error)
      ? `${res.json.error || 'error'}: ${res.json.error_description || ''}`.trim()
      : `HTTP ${res.status}`;
    throw new Error(`ADC token refresh failed (${oauthErr.slice(0, 140)})`);
  }
  const expiresInSec = Math.max(60, Number(res.json.expires_in) || 3500);
  return {
    token: res.json.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    source: 'adc-refresh',
  };
}

export async function resolveAdminAccessToken({ forceRefresh = false } = {}) {
  const diagnostics = {
    corpCa: getCorpCaInfo(),
    proxyConfigured: Boolean(process.env.HTTPS_PROXY || process.env.https_proxy),
    gcloudError: '',
    adcPath: '',
    adcError: '',
  };

  // 1. Explicit environment bearer token
  if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim()) {
    return { token: process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim(), source: 'env-token', diagnostics };
  }

  // 2. Cached token inside process memory
  if (!forceRefresh && cachedAccessToken && cachedAccessToken.token && cachedAccessToken.expiresAt > Date.now() + 120_000) {
    return { ...cachedAccessToken, diagnostics };
  }

  // 3. Local gcloud user session (Windows .exe / bundled Python / .cmd safe)
  const userCliRes = await runGcloudSafe(['auth', 'print-access-token'], 12000);
  if (userCliRes.stdout && userCliRes.stdout.length > 20 && !/\s/.test(userCliRes.stdout)) {
    cachedAccessToken = { token: userCliRes.stdout, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-user' };
    return { ...cachedAccessToken, diagnostics };
  }
  if (userCliRes.error) diagnostics.gcloudError = userCliRes.error;

  // 4. Local ADC JSON refresh over Node HTTPS (with corporate Root CA trust + HTTPS_PROXY; never swallow errors)
  const adcInfo = readAdcJsonSafe();
  diagnostics.adcPath = adcInfo.path || '';
  if (adcInfo.parseError) {
    diagnostics.adcError = `ADC file parse error: ${adcInfo.parseError}`;
  } else if (adcInfo.data && adcInfo.data.type === 'authorized_user' && adcInfo.data.client_id && adcInfo.data.client_secret && adcInfo.data.refresh_token) {
    try {
      const refreshed = await refreshAdcAccessToken(adcInfo.data);
      cachedAccessToken = refreshed;
      return { ...cachedAccessToken, diagnostics };
    } catch (err) {
      diagnostics.adcError = String((err && err.message) || err || 'ADC refresh failed').slice(0, 180);
    }
  } else if (adcInfo.data && adcInfo.data.type) {
    diagnostics.adcError = `Unsupported ADC credential type (${String(adcInfo.data.type)}) — run gcloud auth login or gcloud auth application-default login.`;
  }

  // 5. Local gcloud ADC fallback
  const adcCliRes = await runGcloudSafe(['auth', 'application-default', 'print-access-token'], 12000);
  if (adcCliRes.stdout && adcCliRes.stdout.length > 20 && !/\s/.test(adcCliRes.stdout)) {
    cachedAccessToken = { token: adcCliRes.stdout, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-adc' };
    return { ...cachedAccessToken, diagnostics };
  }
  if (!diagnostics.gcloudError && adcCliRes.error) diagnostics.gcloudError = adcCliRes.error;

  const combinedErr = [diagnostics.adcError, diagnostics.gcloudError].filter(Boolean).join(' | ');
  const isTls = isTlsCertErrorMessage(combinedErr);
  return {
    token: null,
    source: '',
    errorKind: isTls ? 'tls_cert_error' : 'no_auth_session',
    error: isTls
      ? `Corporate TLS proxy certificate rejected by Node (${diagnostics.adcError || diagnostics.gcloudError}). Place your agency Root CA PEM at ~/.gemini/config/.corp-ca.pem or C:\\ProgramData\\Google\\corp-ca.pem (or set NODE_EXTRA_CA_CERTS) and click Refresh Live again.`
      : `No active gcloud or ADC session (${combinedErr || 'run gcloud auth login'}). For locked-down Windows laptops without local gcloud, deploy the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, zero local gcloud/Python/OAuth setup).`,
    diagnostics,
  };
}

async function gcpGetJson(urlStr, accessToken, projectId) {
  try {
    const res = await httpsJsonRequest(urlStr, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-goog-user-project': projectId,
      },
      timeoutMs: 12000,
      maxBytes: MAX_API_BYTES,
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, data: res.json || {} };
    }
    const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: String(msg).slice(0, 180) };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || 'Request failed' };
  }
}

async function gcpPostJson(urlStr, accessToken, projectId, bodyObj) {
  try {
    const bodyStr = bodyObj !== null && bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-user-project': projectId,
    };
    if (bodyStr) headers['Content-Type'] = 'application/json';
    const res = await httpsJsonRequest(urlStr, {
      method: 'POST',
      headers,
      bodyStr: bodyStr || null,
      timeoutMs: 12000,
      maxBytes: MAX_API_BYTES,
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, data: res.json || {} };
    }
    const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: String(msg).slice(0, 180) };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || 'Request failed' };
  }
}

async function runProjectReadOnlyBq(projectId, accessToken, sql, windowDays) {
  const payload = JSON.stringify({
    query: sql,
    useLegacySql: false,
    parameterMode: 'NAMED',
    queryParameters: [
      { name: 'windowDays', parameterType: { type: 'INT64' }, parameterValue: { value: String(windowDays) } },
    ],
    maximumBytesBilled: String(BQ_MAX_BYTES_BILLED),
    timeoutMs: 10000,
  });
  try {
    const res = await httpsJsonRequest(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'x-goog-user-project': projectId,
        },
        bodyStr: payload,
        timeoutMs: 12000,
        maxBytes: MAX_API_BYTES,
      }
    );
    if (res.status >= 200 && res.status < 300 && res.json) {
      return {
        ok: true,
        rows: Array.isArray(res.json.rows) ? res.json.rows : [],
        totalBytesProcessed: Number(res.json.totalBytesProcessed || 0),
      };
    }
    const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: String(msg).slice(0, 180), rows: [] };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || 'BigQuery request failed', rows: [] };
  }
}

function buildAllSpansSummarySql(projectId, datasetId) {
  return (
    `SELECT COUNT(*) AS total_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'generate_content')) AS llm_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'invoke_agent')) AS agent_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'invoke_connector')) AS connector_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'execute_tool')) AS tool_spans, ` +
    `COUNTIF(CONTAINS_SUBSTR(LOWER(name), 'mcp')) AS mcp_spans ` +
    `FROM \`${projectId}.${datasetId}._AllSpans\` ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY)`
  );
}

function buildAllSpansTopOpsSql(projectId, datasetId) {
  return (
    `SELECT name, COUNT(*) AS span_count ` +
    `FROM \`${projectId}.${datasetId}._AllSpans\` ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY name ORDER BY span_count DESC LIMIT 12`
  );
}

function buildAllSpansDailySql(projectId, datasetId) {
  return (
    `SELECT FORMAT_DATE('%Y-%m-%d', DATE(start_time)) AS day_str, ` +
    `COUNT(*) AS total_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'generate_content')) AS llm_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'execute_tool') OR STARTS_WITH(name, 'invoke_connector') OR CONTAINS_SUBSTR(LOWER(name), 'mcp')) AS tool_spans ` +
    `FROM \`${projectId}.${datasetId}._AllSpans\` ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY day_str ORDER BY day_str ASC LIMIT 30`
  );
}

function buildAllSpansModelsSql(projectId, datasetId) {
  return (
    `SELECT COALESCE(NULLIF(STRING(attributes['gen_ai.request.model']), ''), CONCAT('span:', name)) AS model, ` +
    `COUNT(*) AS calls, ` +
    `COALESCE(SUM(SAFE_CAST(STRING(attributes['gen_ai.usage.input_tokens']) AS INT64)), 0) AS input_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(STRING(attributes['gen_ai.usage.output_tokens']) AS INT64)), 0) AS output_tokens ` +
    `FROM \`${projectId}.${datasetId}._AllSpans\` ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `AND (attributes['gen_ai.request.model'] IS NOT NULL OR STARTS_WITH(name, 'generate_content')) ` +
    `GROUP BY model ORDER BY calls DESC LIMIT 20`
  );
}

function buildBaicUsersSql(projectId, datasetId, tableName) {
  return (
    `SELECT COALESCE(labels.user_id, 'unknown') AS user_id, ` +
    `COALESCE(labels.model_provider, 'Google') AS provider, ` +
    `STRING_AGG(DISTINCT labels.model, ', ' LIMIT 6) AS models, ` +
    `STRING_AGG(DISTINCT labels.client_name, ', ' LIMIT 4) AS surfaces, ` +
    `COUNT(*) AS calls, ` +
    `COUNT(DISTINCT labels.trajectory_id) AS sessions, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.prompttokencount AS INT64)), 0) AS input_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.cachedcontenttokencount AS INT64)), 0) AS cached_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.candidatestokencount AS INT64)), 0) AS output_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.thoughtstokencount AS INT64)), 0) AS thoughts_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.totaltokencount AS INT64)), 0) AS total_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.quotaunitsconsumedwtu AS FLOAT64)), 0) AS wtu, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.estimatedpaygcostusd AS FLOAT64)), 0) AS est_payg_usd, ` +
    `STRING_AGG(DISTINCT jsonpayload_v1_inferenceresponselog.metadata.quotatype, ', ' LIMIT 4) AS quota_types ` +
    `FROM \`${projectId}.${datasetId}.${tableName}\` ` +
    `WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY user_id, provider ORDER BY total_tokens DESC LIMIT 25`
  );
}

function buildBaicModelsSql(projectId, datasetId, tableName) {
  return (
    `SELECT COALESCE(labels.model, 'unknown') AS model, ` +
    `COALESCE(labels.model_provider, 'Google') AS provider, ` +
    `COUNT(*) AS calls, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.prompttokencount AS INT64)), 0) AS input_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.cachedcontenttokencount AS INT64)), 0) AS cached_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.candidatestokencount AS INT64)), 0) AS output_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.thoughtstokencount AS INT64)), 0) AS thoughts_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.totaltokencount AS INT64)), 0) AS total_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.quotaunitsconsumedwtu AS FLOAT64)), 0) AS wtu, ` +
    `COALESCE(SUM(SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.estimatedpaygcostusd AS FLOAT64)), 0) AS est_payg_usd ` +
    `FROM \`${projectId}.${datasetId}.${tableName}\` ` +
    `WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY model, provider ORDER BY calls DESC LIMIT 20`
  );
}

function buildAllLogsBaicUsersSql(projectId, datasetId) {
  return (
    `SELECT COALESCE(JSON_VALUE(labels, '$.user_id'), 'unknown') AS user_id, ` +
    `COALESCE(JSON_VALUE(labels, '$.model_provider'), 'Google') AS provider, ` +
    `STRING_AGG(DISTINCT JSON_VALUE(labels, '$.model'), ', ' LIMIT 6) AS models, ` +
    `STRING_AGG(DISTINCT JSON_VALUE(labels, '$.client_name'), ', ' LIMIT 4) AS surfaces, ` +
    `COUNT(*) AS calls, ` +
    `COUNT(DISTINCT JSON_VALUE(labels, '$.trajectory_id')) AS sessions, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.promptTokenCount') AS INT64)), 0) AS input_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.cachedContentTokenCount') AS INT64)), 0) AS cached_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.candidatesTokenCount') AS INT64)), 0) AS output_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.thoughtsTokenCount') AS INT64)), 0) AS thoughts_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.totalTokenCount') AS INT64)), 0) AS total_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.quotaUnitsConsumedWtu') AS FLOAT64)), 0) AS wtu, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.estimatedPaygCostUsd') AS FLOAT64)), 0) AS est_payg_usd, ` +
    `STRING_AGG(DISTINCT JSON_VALUE(json_payload, '$.metadata.quotaType'), ', ' LIMIT 4) AS quota_types ` +
    `FROM \`${projectId}.${datasetId}._AllLogs\` ` +
    `WHERE log_id = 'businessaicode.googleapis.com/inference_response' ` +
    `AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY user_id, provider ORDER BY total_tokens DESC LIMIT 25`
  );
}

function buildAllLogsBaicModelsSql(projectId, datasetId) {
  return (
    `SELECT COALESCE(JSON_VALUE(labels, '$.model'), 'unknown') AS model, ` +
    `COALESCE(JSON_VALUE(labels, '$.model_provider'), 'Google') AS provider, ` +
    `COUNT(*) AS calls, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.promptTokenCount') AS INT64)), 0) AS input_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.cachedContentTokenCount') AS INT64)), 0) AS cached_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.candidatesTokenCount') AS INT64)), 0) AS output_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.thoughtsTokenCount') AS INT64)), 0) AS thoughts_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.totalTokenCount') AS INT64)), 0) AS total_tokens, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.quotaUnitsConsumedWtu') AS FLOAT64)), 0) AS wtu, ` +
    `COALESCE(SUM(SAFE_CAST(JSON_VALUE(json_payload, '$.metadata.estimatedPaygCostUsd') AS FLOAT64)), 0) AS est_payg_usd ` +
    `FROM \`${projectId}.${datasetId}._AllLogs\` ` +
    `WHERE log_id = 'businessaicode.googleapis.com/inference_response' ` +
    `AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY model, provider ORDER BY calls DESC LIMIT 20`
  );
}

async function listCandidateBqDatasets(projectId, accessToken) {
  const encProj = encodeURIComponent(projectId);
  const dsListRes = await gcpGetJson(
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets?maxResults=100`,
    accessToken,
    projectId
  );
  if (!dsListRes.ok || !Array.isArray(dsListRes.data.datasets)) return [];
  return dsListRes.data.datasets
    .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || '').trim())
    .filter((id) => DATASET_ID_RE.test(id));
}

const DE_ENDPOINTS = [
  { loc: 'global', host: 'https://discoveryengine.googleapis.com/v1' },
  { loc: 'us', host: 'https://us-discoveryengine.googleapis.com/v1' },
];

async function fetchPaginatedUserLicenses(encProj, token, cleanProj, loc = 'global', host = 'https://discoveryengine.googleapis.com/v1') {
  const baseUrl = `${host}/projects/${encProj}/locations/${loc}/userStores/default_user_store/userLicenses?pageSize=200`;
  const first = await gcpGetJson(baseUrl, token, cleanProj);
  if (!first.ok) return first;
  const merged = Array.isArray(first.data.userLicenses) ? [...first.data.userLicenses] : [];
  let pageToken = first.data.nextPageToken ? String(first.data.nextPageToken) : '';
  for (let page = 1; page < 5 && pageToken; page++) {
    const nextRes = await gcpGetJson(`${baseUrl}&pageToken=${encodeURIComponent(pageToken)}`, token, cleanProj);
    if (!nextRes.ok || !Array.isArray(nextRes.data.userLicenses)) break;
    merged.push(...nextRes.data.userLicenses);
    pageToken = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
  }
  return { ok: true, status: first.status, data: { ...first.data, userLicenses: merged } };
}

async function fetchDiscoveryLocation(encProj, token, cleanProj, loc, host) {
  const [dsRes, engRes, ulRes, lcRes] = await Promise.all([
    gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/collections/default_collection/dataStores?pageSize=100`, token, cleanProj),
    gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/collections/default_collection/engines?pageSize=100`, token, cleanProj),
    fetchPaginatedUserLicenses(encProj, token, cleanProj, loc, host),
    gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/licenseConfigs?pageSize=100`, token, cleanProj),
  ]);
  return { loc, dsRes, engRes, ulRes, lcRes };
}

async function queryTraceAllSpansWithDiscovery(projectId, accessToken, windowDays, datasetsPromise) {
  let targetDataset = 'trace_link';
  let sumRes = await runProjectReadOnlyBq(
    projectId,
    accessToken,
    buildAllSpansSummarySql(projectId, targetDataset),
    windowDays
  );

  // If `trace_link._AllSpans` does not exist, inspect BigQuery datasets to discover an alternate trace dataset.
  if (!sumRes.ok && /not found/i.test(sumRes.error || '')) {
    const encProj = encodeURIComponent(projectId);
    const allDs = await datasetsPromise;
    const candidateDatasets = allDs
      .filter((id) => id !== 'trace_link')
      .sort((a, b) => (/trace|otel|telemetry|span/i.test(a) ? 0 : 1) - (/trace|otel|telemetry|span/i.test(b) ? 0 : 1))
      .slice(0, 10);

    for (const dsId of candidateDatasets) {
      const tblRes = await gcpGetJson(
        `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(dsId)}/tables/_AllSpans`,
        accessToken,
        projectId
      );
      if (tblRes.ok) {
        targetDataset = dsId;
        sumRes = await runProjectReadOnlyBq(
          projectId,
          accessToken,
          buildAllSpansSummarySql(projectId, targetDataset),
          windowDays
        );
        break;
      }
    }
  }

  let topOpsRes = { ok: false, rows: [], error: '' };
  let dailyRes = { ok: false, rows: [], error: '' };
  let modelsRes = { ok: false, rows: [], error: '' };
  if (sumRes.ok) {
    [topOpsRes, dailyRes, modelsRes] = await Promise.all([
      runProjectReadOnlyBq(projectId, accessToken, buildAllSpansTopOpsSql(projectId, targetDataset), windowDays),
      runProjectReadOnlyBq(projectId, accessToken, buildAllSpansDailySql(projectId, targetDataset), windowDays),
      runProjectReadOnlyBq(projectId, accessToken, buildAllSpansModelsSql(projectId, targetDataset), windowDays),
    ]);
  }

  return {
    datasetId: targetDataset,
    tablePath: `${projectId}.${targetDataset}._AllSpans`,
    sumRes,
    topOpsRes,
    dailyRes,
    modelsRes,
  };
}

function stripUserPrefix(raw) {
  const s = String(raw || 'unknown').trim();
  return s.startsWith('user:') ? s.slice(5) : s;
}

function aggregateBaicLoggingEntries(entries) {
  const byUser = new Map();
  const byModel = new Map();
  for (const e of entries) {
    const lbl = (e && e.labels) || {};
    const meta = (e && e.jsonPayload && e.jsonPayload.metadata) || {};
    const rawUser = String(lbl.user_id || 'unknown');
    const provider = String(lbl.model_provider || 'Google');
    const model = String(lbl.model || 'unknown');
    const surface = String(lbl.client_name || '');
    const traj = String(lbl.trajectory_id || '');
    const qType = String(meta.quotaType || '');
    const inp = Number(meta.promptTokenCount || 0) || 0;
    const cached = Number(meta.cachedContentTokenCount || 0) || 0;
    const out = Number(meta.candidatesTokenCount || 0) || 0;
    const thoughts = Number(meta.thoughtsTokenCount || 0) || 0;
    const total = Number(meta.totalTokenCount || 0) || (inp + out + thoughts);
    const wtu = Number(meta.quotaUnitsConsumedWtu || 0) || 0;
    const payg = Number(meta.estimatedPaygCostUsd || 0) || 0;

    const uKey = `${rawUser}||${provider}`;
    if (!byUser.has(uKey)) {
      byUser.set(uKey, {
        rawUser, provider, models: new Set(), surfaces: new Set(), sessions: new Set(),
        quotaTypes: new Set(), calls: 0, inp: 0, cached: 0, out: 0, thoughts: 0, total: 0, wtu: 0, payg: 0,
      });
    }
    const u = byUser.get(uKey);
    if (model) u.models.add(model);
    if (surface) u.surfaces.add(surface);
    if (traj) u.sessions.add(traj);
    if (qType) u.quotaTypes.add(qType);
    u.calls += 1; u.inp += inp; u.cached += cached; u.out += out; u.thoughts += thoughts;
    u.total += total; u.wtu += wtu; u.payg += payg;

    const mKey = `${model}||${provider}`;
    if (!byModel.has(mKey)) {
      byModel.set(mKey, { model, provider, calls: 0, inp: 0, cached: 0, out: 0, thoughts: 0, total: 0, wtu: 0, payg: 0 });
    }
    const m = byModel.get(mKey);
    m.calls += 1; m.inp += inp; m.cached += cached; m.out += out; m.thoughts += thoughts;
    m.total += total; m.wtu += wtu; m.payg += payg;
  }

  const perUser = Array.from(byUser.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 25)
    .map((u) => ({
      user: stripUserPrefix(u.rawUser),
      rawUserId: u.rawUser,
      provider: u.provider,
      models: Array.from(u.models).slice(0, 6).join(', '),
      surfaces: Array.from(u.surfaces).slice(0, 4).join(', '),
      calls: u.calls,
      sessions: u.sessions.size,
      inputTokens: u.inp,
      cachedTokens: u.cached,
      cacheHitPct: u.inp > 0 ? Math.min(100, Number(((u.cached / u.inp) * 100).toFixed(1))) : 0,
      outputTokens: u.out,
      thoughtsTokens: u.thoughts,
      totalTokens: u.total,
      wtu: Number(u.wtu.toFixed(1)),
      estPaygUsd: Number(u.payg.toFixed(4)),
      quotaTypes: Array.from(u.quotaTypes).slice(0, 4).join(', '),
    }));

  const models = Array.from(byModel.values())
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 20)
    .map((m) => ({
      model: m.model,
      provider: m.provider,
      calls: m.calls,
      inputTokens: m.inp,
      cachedTokens: m.cached,
      cacheHitPct: m.inp > 0 ? Math.min(100, Number(((m.cached / m.inp) * 100).toFixed(1))) : 0,
      outputTokens: m.out,
      thoughtsTokens: m.thoughts,
      totalTokens: m.total,
      wtu: Number(m.wtu.toFixed(1)),
      estPaygUsd: Number(m.payg.toFixed(4)),
    }));

  return { perUser, models };
}

function summarizeBaicBreakdown(sourceMode, sourceTable, error, perUserBreakdown, baicModels) {
  let totalCalls = 0;
  let totalInput = 0;
  let totalCached = 0;
  let totalOutput = 0;
  let totalThoughts = 0;
  let totalTokens = 0;
  let totalWtu = 0;
  let totalEstPaygUsd = 0;
  let anthropicTokens = 0;
  let anthropicSpendUsd = 0;
  let anthropicCalls = 0;
  const allQuotaTypes = new Set();

  for (const u of perUserBreakdown) {
    totalCalls += u.calls;
    totalInput += u.inputTokens;
    totalCached += u.cachedTokens;
    totalOutput += u.outputTokens;
    totalThoughts += u.thoughtsTokens;
    totalTokens += u.totalTokens;
    totalWtu += u.wtu;
    totalEstPaygUsd += u.estPaygUsd;
    if (String(u.provider || '').toLowerCase() !== 'google') {
      anthropicTokens += u.totalTokens;
      anthropicSpendUsd += u.estPaygUsd;
      anthropicCalls += u.calls;
    }
    if (u.quotaTypes) {
      for (const qt of String(u.quotaTypes).split(',')) {
        const clean = qt.trim();
        if (clean) allQuotaTypes.add(clean);
      }
    }
  }

  const cacheHitPct = totalInput > 0 ? Math.min(100, Number(((totalCached / totalInput) * 100).toFixed(1))) : 0;
  // Conservative prompt-cache discount approximation (~75% input discount on cached subset when billed PayGo)
  const estCacheSavingsUsd = totalInput > 0 && totalCached > 0 && totalEstPaygUsd > 0
    ? Number((totalEstPaygUsd * (totalCached / totalInput) * 0.6).toFixed(2))
    : 0;

  return {
    available: sourceMode !== 'not-configured',
    sourceMode,
    sourceTable: sourceTable || '',
    error: error || '',
    perUserBreakdown,
    baicModels,
    summary: {
      uniqueUsers: new Set(perUserBreakdown.map((u) => u.user)).size,
      totalCalls,
      totalInputTokens: totalInput,
      totalCachedTokens: totalCached,
      cacheHitPct,
      totalOutputTokens: totalOutput,
      totalThoughtsTokens: totalThoughts,
      totalTokens,
      totalWtu: Number(totalWtu.toFixed(1)),
      totalEstPaygUsd: Number(totalEstPaygUsd.toFixed(2)),
      estCacheSavingsUsd,
      anthropicTokens,
      anthropicSpendUsd: Number(anthropicSpendUsd.toFixed(2)),
      anthropicCalls,
      quotaTypes: Array.from(allQuotaTypes),
    },
  };
}

async function queryBaicTokenomicsWithDiscovery(projectId, accessToken, windowDays, datasetsPromise) {
  const encProj = encodeURIComponent(projectId);
  const allDs = await datasetsPromise;
  const BAIC_TABLE = 'businessaicode_googleapis_com_inference_response';

  // Prioritize common export/FinOps datasets first
  const sortedDs = [...allDs].sort((a, b) => {
    const score = (x) => (/ge_ediscovery|ai_token|token_analytics|finops/i.test(x) ? 0 : /log|audit|analytics|telemetry/i.test(x) ? 1 : 2);
    return score(a) - score(b);
  }).slice(0, 20);

  const checkTablesInBatches = async (datasets, tableName) => {
    for (let i = 0; i < datasets.length; i += 5) {
      const batch = datasets.slice(i, i + 5);
      const hits = await Promise.all(
        batch.map(async (ds) => {
          const res = await gcpGetJson(
            `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(ds)}/tables/${encodeURIComponent(tableName)}`,
            accessToken,
            projectId
          );
          return res.ok ? ds : null;
        })
      );
      const found = hits.find(Boolean);
      if (found) return found;
    }
    return '';
  };

  // (a) Direct inference_response BigQuery sink table
  const sinkDs = await checkTablesInBatches(sortedDs, BAIC_TABLE);
  if (sinkDs) {
    const [uRes, mRes] = await Promise.all([
      runProjectReadOnlyBq(projectId, accessToken, buildBaicUsersSql(projectId, sinkDs, BAIC_TABLE), windowDays),
      runProjectReadOnlyBq(projectId, accessToken, buildBaicModelsSql(projectId, sinkDs, BAIC_TABLE), windowDays),
    ]);
    if (uRes.ok) {
      const perUser = uRes.rows.map((r) => {
        const inp = Number(r.f?.[6]?.v || 0);
        const cached = Number(r.f?.[7]?.v || 0);
        return {
          user: stripUserPrefix(r.f?.[0]?.v || 'unknown'),
          rawUserId: String(r.f?.[0]?.v || 'unknown'),
          provider: String(r.f?.[1]?.v || 'Google'),
          models: String(r.f?.[2]?.v || ''),
          surfaces: String(r.f?.[3]?.v || ''),
          calls: Number(r.f?.[4]?.v || 0),
          sessions: Number(r.f?.[5]?.v || 0),
          inputTokens: inp,
          cachedTokens: cached,
          cacheHitPct: inp > 0 ? Math.min(100, Number(((cached / inp) * 100).toFixed(1))) : 0,
          outputTokens: Number(r.f?.[8]?.v || 0),
          thoughtsTokens: Number(r.f?.[9]?.v || 0),
          totalTokens: Number(r.f?.[10]?.v || 0),
          wtu: Number(Number(r.f?.[11]?.v || 0).toFixed(1)),
          estPaygUsd: Number(Number(r.f?.[12]?.v || 0).toFixed(4)),
          quotaTypes: String(r.f?.[13]?.v || ''),
        };
      });
      const baicModels = (mRes.ok ? mRes.rows : []).map((r) => {
        const inp = Number(r.f?.[3]?.v || 0);
        const cached = Number(r.f?.[4]?.v || 0);
        return {
          model: String(r.f?.[0]?.v || 'unknown'),
          provider: String(r.f?.[1]?.v || 'Google'),
          calls: Number(r.f?.[2]?.v || 0),
          inputTokens: inp,
          cachedTokens: cached,
          cacheHitPct: inp > 0 ? Math.min(100, Number(((cached / inp) * 100).toFixed(1))) : 0,
          outputTokens: Number(r.f?.[5]?.v || 0),
          thoughtsTokens: Number(r.f?.[6]?.v || 0),
          totalTokens: Number(r.f?.[7]?.v || 0),
          wtu: Number(Number(r.f?.[8]?.v || 0).toFixed(1)),
          estPaygUsd: Number(Number(r.f?.[9]?.v || 0).toFixed(4)),
        };
      });
      return summarizeBaicBreakdown('bigquery-sink', `${projectId}.${sinkDs}.${BAIC_TABLE}`, '', perUser, baicModels);
    }
  }

  // (b) Log Analytics _AllLogs linked dataset
  const logDsCandidates = allDs
    .filter((d) => /log|default|analytics/i.test(d))
    .slice(0, 10);
  const allLogsDs = await checkTablesInBatches(logDsCandidates, '_AllLogs');
  if (allLogsDs) {
    const [uRes, mRes] = await Promise.all([
      runProjectReadOnlyBq(projectId, accessToken, buildAllLogsBaicUsersSql(projectId, allLogsDs), windowDays),
      runProjectReadOnlyBq(projectId, accessToken, buildAllLogsBaicModelsSql(projectId, allLogsDs), windowDays),
    ]);
    if (uRes.ok && uRes.rows.length > 0) {
      const perUser = uRes.rows.map((r) => {
        const inp = Number(r.f?.[6]?.v || 0);
        const cached = Number(r.f?.[7]?.v || 0);
        return {
          user: stripUserPrefix(r.f?.[0]?.v || 'unknown'),
          rawUserId: String(r.f?.[0]?.v || 'unknown'),
          provider: String(r.f?.[1]?.v || 'Google'),
          models: String(r.f?.[2]?.v || ''),
          surfaces: String(r.f?.[3]?.v || ''),
          calls: Number(r.f?.[4]?.v || 0),
          sessions: Number(r.f?.[5]?.v || 0),
          inputTokens: inp,
          cachedTokens: cached,
          cacheHitPct: inp > 0 ? Math.min(100, Number(((cached / inp) * 100).toFixed(1))) : 0,
          outputTokens: Number(r.f?.[8]?.v || 0),
          thoughtsTokens: Number(r.f?.[9]?.v || 0),
          totalTokens: Number(r.f?.[10]?.v || 0),
          wtu: Number(Number(r.f?.[11]?.v || 0).toFixed(1)),
          estPaygUsd: Number(Number(r.f?.[12]?.v || 0).toFixed(4)),
          quotaTypes: String(r.f?.[13]?.v || ''),
        };
      });
      const baicModels = (mRes.ok ? mRes.rows : []).map((r) => {
        const inp = Number(r.f?.[3]?.v || 0);
        const cached = Number(r.f?.[4]?.v || 0);
        return {
          model: String(r.f?.[0]?.v || 'unknown'),
          provider: String(r.f?.[1]?.v || 'Google'),
          calls: Number(r.f?.[2]?.v || 0),
          inputTokens: inp,
          cachedTokens: cached,
          cacheHitPct: inp > 0 ? Math.min(100, Number(((cached / inp) * 100).toFixed(1))) : 0,
          outputTokens: Number(r.f?.[5]?.v || 0),
          thoughtsTokens: Number(r.f?.[6]?.v || 0),
          totalTokens: Number(r.f?.[7]?.v || 0),
          wtu: Number(Number(r.f?.[8]?.v || 0).toFixed(1)),
          estPaygUsd: Number(Number(r.f?.[9]?.v || 0).toFixed(4)),
        };
      });
      return summarizeBaicBreakdown('all-logs-analytics', `${projectId}.${allLogsDs}._AllLogs`, '', perUser, baicModels);
    }
  }

  // (c) Fallback read-only Cloud Logging entries:list probe
  const sinceIso = new Date(Date.now() - windowDays * 86400 * 1000).toISOString();
  const logRes = await gcpPostJson(
    'https://logging.googleapis.com/v2/entries:list',
    accessToken,
    projectId,
    {
      resourceNames: [`projects/${projectId}`],
      filter: `logName="projects/${projectId}/logs/businessaicode.googleapis.com%2Finference_response" AND timestamp>="${sinceIso}"`,
      orderBy: 'timestamp desc',
      pageSize: 100,
    }
  );
  if (logRes.ok && Array.isArray(logRes.data.entries) && logRes.data.entries.length > 0) {
    const agg = aggregateBaicLoggingEntries(logRes.data.entries);
    return summarizeBaicBreakdown(
      'cloud-logging-entries',
      `projects/${projectId}/logs/businessaicode.googleapis.com/inference_response (last ${logRes.data.entries.length} entries)`,
      '',
      agg.perUser,
      agg.models
    );
  }

  const fallbackErr = !logRes.ok
    ? (logRes.error || 'Cloud Logging API unavailable')
    : 'No businessaicode.googleapis.com/inference_response logs or BigQuery export found yet';
  return summarizeBaicBreakdown('not-configured', '', fallbackErr, [], []);
}

function parseBudgetAmountUsd(b) {
  const sp = b && b.amount && b.amount.specifiedAmount;
  if (!sp) return null;
  const units = Number(sp.units || 0);
  const nanos = Number(sp.nanos || 0) / 1e9;
  return Number((units + nanos).toFixed(2));
}

async function fetchProjectSpendCaps(projectId, accessToken, billingAccountName, projectNumberResource) {
  const cleanAcct = String(billingAccountName || '').trim();
  if (!cleanAcct || !BILLING_ACCOUNT_RE.test(cleanAcct)) {
    return { status: 'no-billing', error: 'No active Cloud Billing account attached', aiplatformCap: null, cloudRunCap: null, budgets: [] };
  }
  const budRes = await gcpGetJson(
    `https://billingbudgets.googleapis.com/v1/${cleanAcct}/budgets`,
    accessToken,
    projectId
  );
  if (!budRes.ok) {
    const cls = classifySourceStatus(budRes);
    const st = cls.statusLabel === 'API Disabled' ? 'api-disabled' : cls.statusLabel === 'Permission Needed' ? 'permission-denied' : 'error';
    return { status: st, error: budRes.error || 'Unable to query Cloud Billing Budgets API', aiplatformCap: null, cloudRunCap: null, budgets: [] };
  }

  const allBudgets = Array.isArray(budRes.data.budgets) ? budRes.data.budgets : [];
  const pNumStr = String(projectNumberResource || '').trim();
  const pIdResource = `projects/${projectId}`;
  const matched = allBudgets.filter((b) => {
    const projs = (b.budgetFilter && Array.isArray(b.budgetFilter.projects)) ? b.budgetFilter.projects : [];
    if (projs.length === 0) return true;
    return projs.some((p) => p === pIdResource || (pNumStr && p === pNumStr));
  });

  const normalized = matched.map((b) => {
    const svcs = (b.budgetFilter && Array.isArray(b.budgetFilter.services)) ? b.budgetFilter.services : [];
    const name = String(b.displayName || 'Unnamed Budget');
    const amountUsd = parseBudgetAmountUsd(b);
    const spendCap = b.spendCap || null;
    const outputState = spendCap && spendCap.outputState ? String(spendCap.outputState) : (Array.isArray(b.thresholdRules) && b.thresholdRules.length ? 'ALERT_ONLY' : 'CONFIGURED');
    const isAi = svcs.includes('services/C7E2-9256-1C43') || /vertex|aiplatform|gemini|claude|antigravity|\bai\b/i.test(name);
    const isRun = svcs.includes('services/152E-C115-5142') || /cloud\s*run|run\.googleapis/i.test(name);
    return { name, amountUsd, services: svcs, outputState, isAi, isRun };
  });

  const aiplatformCap = normalized.find((b) => b.isAi) || null;
  const cloudRunCap = normalized.find((b) => b.isRun) || null;
  return {
    status: normalized.length > 0 ? 'configured' : 'none-for-project',
    error: '',
    aiplatformCap,
    cloudRunCap,
    budgets: normalized.slice(0, 12),
  };
}

function decodeFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return String(v.stringValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  return null;
}

export function formatBillingMonthTz(nowMs = Date.now(), timeZone = 'America/Los_Angeles') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: String(timeZone || 'America/Los_Angeles').trim(),
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date(nowMs));
    let y = '';
    let m = '';
    for (const p of parts) {
      if (p.type === 'year') y = p.value;
      if (p.type === 'month') m = p.value;
    }
    if (y && m) return `${y}-${m}`;
  } catch {}
  return new Date(nowMs).toISOString().slice(0, 7);
}

const RATEV2_TIER_SPECS = [
  {
    tierId: 'enterprise_plus',
    tierLabel: 'Enterprise Plus',
    netUsageMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_plus_pp_weekly_regional/net_usage',
    limitMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_plus_pp_weekly_regional/limit',
  },
  {
    tierId: 'enterprise_standard',
    tierLabel: 'Enterprise Standard',
    netUsageMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_standard_pp_weekly_regional/net_usage',
    limitMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_standard_pp_weekly_regional/limit',
  },
];

function parseWindowDurationSec(windowSize) {
  const s = String(windowSize || '7d').trim().toLowerCase();
  const m = s.match(/^(\d+)\s*([dhms])$/);
  if (!m) return 7 * 86400;
  const n = Number(m[1]);
  if (m[2] === 'd') return n * 86400;
  if (m[2] === 'h') return n * 3600;
  if (m[2] === 'm') return n * 60;
  return n;
}

function readMonitoringPointValue(point) {
  if (!point || !point.value) return 0;
  const raw = point.value.int64Value ?? point.value.doubleValue ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function parseRatev2PooledQuota(tierPayloads = [], nowMs = Date.now()) {
  const checkedAt = new Date(nowMs).toISOString();
  const tiers = [];
  let anyApiOk = false;
  let firstError = '';

  for (const item of tierPayloads) {
    const usageRes = item && item.usageRes;
    const limitRes = item && item.limitRes;
    if ((usageRes && usageRes.ok) || (limitRes && limitRes.ok)) anyApiOk = true;
    if (!firstError && usageRes && !usageRes.ok && usageRes.error) firstError = usageRes.error;
    if (!firstError && limitRes && !limitRes.ok && limitRes.error) firstError = limitRes.error;

    const limitByLoc = new Map();
    const limitSeries = limitRes && limitRes.ok && Array.isArray(limitRes.data?.timeSeries) ? limitRes.data.timeSeries : [];
    for (const s of limitSeries) {
      const labels = (s && s.metric && s.metric.labels) || {};
      const loc = String(labels.regional_location || s?.resource?.labels?.location || 'global');
      const pt = Array.isArray(s.points) && s.points[0] ? s.points[0] : null;
      const val = readMonitoringPointValue(pt);
      const sampleAt = String(pt?.interval?.endTime || pt?.interval?.startTime || '');
      const prev = limitByLoc.get(loc);
      if (!prev || val > prev.limit) {
        limitByLoc.set(loc, {
          limit: val,
          limitName: String(labels.limit_name || ''),
          windowSize: String(labels.window_size || '7d'),
          latestSampleAt: sampleAt,
        });
      }
    }

    const usageByLoc = new Map();
    const usageSeries = usageRes && usageRes.ok && Array.isArray(usageRes.data?.timeSeries) ? usageRes.data.timeSeries : [];
    for (const s of usageSeries) {
      const labels = (s && s.metric && s.metric.labels) || {};
      const loc = String(labels.regional_location || s?.resource?.labels?.location || 'global');
      const windowSize = String(labels.window_size || '7d');
      const windowDurSec = parseWindowDurationSec(windowSize);
      const wstSec = Number(labels.window_start_time || 0);
      const pt = Array.isArray(s.points) && s.points[0] ? s.points[0] : null;
      const val = readMonitoringPointValue(pt);
      const sampleAt = String(pt?.interval?.endTime || pt?.interval?.startTime || '');
      const resetMs = Number.isFinite(wstSec) && wstSec > 0 ? (wstSec + windowDurSec) * 1000 : 0;

      // Keep strictly active (unexpired) 7-day floating windows.
      if (resetMs > 0 && resetMs <= nowMs) continue;

      let agg = usageByLoc.get(loc);
      if (!agg) {
        agg = {
          netUsage: 0,
          activeBuckets: 0,
          dominantVal: -1,
          windowStartSec: 0,
          windowResetMs: 0,
          windowSize,
          limitName: String(labels.limit_name || ''),
          latestSampleAt: sampleAt,
        };
        usageByLoc.set(loc, agg);
      }
      agg.netUsage += val;
      agg.activeBuckets += 1;
      if (sampleAt && (!agg.latestSampleAt || sampleAt > agg.latestSampleAt)) agg.latestSampleAt = sampleAt;
      if (wstSec > 0 && (val > agg.dominantVal || (val === agg.dominantVal && wstSec > agg.windowStartSec))) {
        agg.dominantVal = val;
        agg.windowStartSec = wstSec;
        agg.windowResetMs = resetMs;
        agg.windowSize = windowSize;
      }
    }

    const allLocs = Array.from(new Set([...limitByLoc.keys(), ...usageByLoc.keys()])).sort();
    for (const loc of allLocs) {
      const lim = limitByLoc.get(loc) || { limit: 0, limitName: '', windowSize: '7d', latestSampleAt: '' };
      const usg = usageByLoc.get(loc) || null;
      const netUsage = usg ? Math.round(usg.netUsage) : 0;
      const limit = Math.round(lim.limit || 0);
      if (limit <= 0 && netUsage <= 0) continue;
      const utilizationPct = limit > 0 ? Number(((netUsage / limit) * 100).toFixed(2)) : 0;
      const windowStartSec = usg ? usg.windowStartSec : 0;
      const windowResetMs = usg ? usg.windowResetMs : 0;
      tiers.push({
        tierId: item.tierId,
        tierLabel: item.tierLabel,
        location: loc,
        limitName: (usg && usg.limitName) || lim.limitName || '',
        windowSize: (usg && usg.windowSize) || lim.windowSize || '7d',
        netUsage,
        limit,
        utilizationPct,
        windowStartSec,
        windowStartAt: windowStartSec > 0 ? new Date(windowStartSec * 1000).toISOString() : '',
        windowResetAt: windowResetMs > 0 ? new Date(windowResetMs).toISOString() : '',
        msUntilReset: windowResetMs > nowMs ? windowResetMs - nowMs : 0,
        activeBuckets: usg ? usg.activeBuckets : 0,
        windowState: usg && usg.activeBuckets > 0 ? 'active' : 'idle',
        latestSampleAt: (usg && usg.latestSampleAt) || lim.latestSampleAt || '',
      });
    }
  }

  const totalNetUsage = tiers.reduce((acc, t) => acc + t.netUsage, 0);
  const totalLimit = tiers.reduce((acc, t) => acc + t.limit, 0);
  const overallUtilizationPct = totalLimit > 0 ? Number(((totalNetUsage / totalLimit) * 100).toFixed(2)) : 0;
  const activeResetTiers = tiers.filter((t) => t.windowResetAt).sort((a, b) => b.netUsage - a.netUsage);

  return {
    available: tiers.length > 0,
    status: tiers.length > 0 ? 'live' : anyApiOk ? 'no-data' : 'unavailable',
    error: tiers.length > 0 || anyApiOk ? '' : firstError,
    checkedAt,
    tiers,
    primaryResetAt: activeResetTiers[0]?.windowResetAt || '',
    totalNetUsage,
    totalLimit,
    overallUtilizationPct,
  };
}

async function fetchPooledWtuQuota(cleanProj, accessToken, nowMs = Date.now()) {
  const encProj = encodeURIComponent(cleanProj);
  const startIso = new Date(nowMs - 7 * 86400 * 1000).toISOString();
  const endIso = new Date(nowMs).toISOString();
  const buildUrl = (metricType) => {
    const qs = new URLSearchParams({
      filter: `metric.type="${metricType}"`,
      'interval.startTime': startIso,
      'interval.endTime': endIso,
      'aggregation.alignmentPeriod': '3600s',
      'aggregation.perSeriesAligner': 'ALIGN_MAX',
    });
    return `https://monitoring.googleapis.com/v3/projects/${encProj}/timeSeries?${qs.toString()}`;
  };

  const results = await Promise.all(
    RATEV2_TIER_SPECS.map(async (spec) => {
      const [usageRes, limitRes] = await Promise.all([
        gcpGetJson(buildUrl(spec.netUsageMetric), accessToken, cleanProj),
        gcpGetJson(buildUrl(spec.limitMetric), accessToken, cleanProj),
      ]);
      return { ...spec, usageRes, limitRes };
    })
  );
  return parseRatev2PooledQuota(results, nowMs);
}

export function parseUserCapsStatusDoc(res, nowMs = Date.now()) {
  if (!res || !res.ok) {
    return {
      available: false,
      status: res && res.status ? res.status : 0,
      mode: 'unknown',
      enforcementBackend: '',
      monthlyCapUsd: null,
      weeklyQuotaCapUsd: null,
      velocityCapUsd: null,
      costBasis: '',
      billingTimezone: '',
      currentMonth: '',
      currentWeekKey: '',
      weeklyWindowStart: '',
      weeklyWindowResetAt: '',
      adminUnblockEnabled: false,
      updatedAt: '',
      stale: false,
    };
  }
  const f = (res.data && res.data.fields) || {};
  const modeRaw = String(decodeFirestoreValue(f.mode) || '').trim().toLowerCase();
  const mode = (modeRaw === 'monitor' || modeRaw === 'enforce') ? modeRaw : 'unknown';
  const capVal = decodeFirestoreValue(f.monthlyCapUsd);
  const weeklyCapVal = decodeFirestoreValue(f.weeklyQuotaCapUsd);
  const velVal = decodeFirestoreValue(f.velocityCapUsd);
  const monthlyCapUsd = (capVal !== null && capVal !== undefined && Number.isFinite(Number(capVal))) ? Number(capVal) : null;
  const weeklyQuotaCapUsd = (weeklyCapVal !== null && weeklyCapVal !== undefined && Number.isFinite(Number(weeklyCapVal)) && Number(weeklyCapVal) > 0) ? Number(weeklyCapVal) : null;
  const velocityCapUsd = (velVal !== null && velVal !== undefined && Number.isFinite(Number(velVal))) ? Number(velVal) : null;
  const costBasis = String(decodeFirestoreValue(f.costBasis) || '');
  const billingTimezone = String(decodeFirestoreValue(f.billingTimezone) || '');
  const currentMonth = String(decodeFirestoreValue(f.currentMonth) || '');
  const currentWeekKey = String(decodeFirestoreValue(f.currentWeekKey) || '');
  const weeklyWindowStart = String(decodeFirestoreValue(f.weeklyWindowStart) || '');
  const weeklyWindowResetAt = String(decodeFirestoreValue(f.weeklyWindowResetAt) || '');
  const enforcementBackend = String(decodeFirestoreValue(f.enforcementBackend) || '');
  const adminUnblockEnabled = Boolean(decodeFirestoreValue(f.adminUnblockEnabled));
  const updatedAtRaw = decodeFirestoreValue(f.updatedAt);
  const updatedAt = updatedAtRaw ? String(updatedAtRaw) : '';
  const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const stale = Number.isFinite(updatedMs) ? (nowMs - updatedMs > 15 * 60 * 1000) : false;
  return {
    available: true,
    status: 200,
    mode,
    enforcementBackend,
    monthlyCapUsd,
    weeklyQuotaCapUsd,
    velocityCapUsd,
    costBasis,
    billingTimezone,
    currentMonth,
    currentWeekKey,
    weeklyWindowStart,
    weeklyWindowResetAt,
    adminUnblockEnabled,
    updatedAt,
    stale,
  };
}

export function parseUserCapsDocuments(res, currentMonth = formatBillingMonthTz(Date.now()), activeWeekKey = '') {
  if (!res || !res.ok) return [];
  const targetMonth = String(currentMonth || '').trim() || formatBillingMonthTz(Date.now());
  const docs = Array.isArray(res.data && res.data.documents) ? res.data.documents : [];
  const rows = [];
  for (const d of docs) {
    const f = (d && d.fields) || {};
    const docId = String((d && d.name) || '').split('/').pop() || '';
    const user = String(decodeFirestoreValue(f.user) || docId.replace(/^\d{4}-\d{2}_/, '') || '(unknown)');
    const month = String(decodeFirestoreValue(f.month) || (docId.match(/^(\d{4}-\d{2})_/)?.[1] || ''));
    if (month !== targetMonth) continue;
    const usdRaw = Number(decodeFirestoreValue(f.usd) || 0);
    const usd = Number.isFinite(usdRaw) ? usdRaw : 0;
    const inQuotaUsdRaw = Number(decodeFirestoreValue(f.inQuotaUsd) || 0);
    const overageUsdRaw = Number(decodeFirestoreValue(f.overageUsd) || 0);
    const thirdPartyUsdRaw = Number(decodeFirestoreValue(f.thirdPartyUsd) || 0);
    const docWeekKey = String(decodeFirestoreValue(f.weekKey) || '');
    const wkMap = decodeFirestoreValue(f.wk);
    const targetWeek = String(activeWeekKey || docWeekKey || '');
    let weeklyInQuotaUsd = 0;
    if (wkMap && typeof wkMap === 'object' && targetWeek && Number.isFinite(Number(wkMap[targetWeek]))) {
      weeklyInQuotaUsd = Number(wkMap[targetWeek]);
    } else if (!activeWeekKey || docWeekKey === activeWeekKey) {
      const wRaw = Number(decodeFirestoreValue(f.weeklyInQuotaUsd) || 0);
      weeklyInQuotaUsd = Number.isFinite(wRaw) ? wRaw : 0;
    }

    const resetOffsetMonth = String(decodeFirestoreValue(f.resetOffsetMonth) || '');
    const resetOffsetMonthlyRaw = Number(decodeFirestoreValue(f.resetOffsetMonthlyUsd) || 0);
    const resetOffsetMonthlyUsd = (resetOffsetMonth === month && Number.isFinite(resetOffsetMonthlyRaw) && resetOffsetMonthlyRaw > 0)
      ? resetOffsetMonthlyRaw
      : 0;
    const effectiveMonthlyUsd = Math.max(0, Number((usd - resetOffsetMonthlyUsd).toFixed(4)));

    const resetOffsetWeekKey = String(decodeFirestoreValue(f.resetOffsetWeekKey) || '');
    const resetOffsetWeeklyRaw = Number(decodeFirestoreValue(f.resetOffsetWeeklyUsd) || 0);
    const resetOffsetWeeklyUsd = (targetWeek && resetOffsetWeekKey === targetWeek && Number.isFinite(resetOffsetWeeklyRaw) && resetOffsetWeeklyRaw > 0)
      ? resetOffsetWeeklyRaw
      : 0;
    const effectiveWeeklyUsd = Math.max(0, Number((weeklyInQuotaUsd - resetOffsetWeeklyUsd).toFixed(4)));

    const wtu = Number(decodeFirestoreValue(f.wtu) || 0);
    const tokens = Number(decodeFirestoreValue(f.tokens) || 0);
    const calls = Number(decodeFirestoreValue(f.calls) || 0);
    const state = String(decodeFirestoreValue(f.state) || 'ok').toLowerCase();
    const capReason = String(decodeFirestoreValue(f.capReason) || '').toLowerCase();
    const principalKind = String(decodeFirestoreValue(f.principalKind) || 'google').toLowerCase();
    const cooldownUntil = decodeFirestoreValue(f.cooldownUntil);
    const updatedAt = decodeFirestoreValue(f.updatedAt);
    rows.push({
      user,
      month,
      usd,
      effectiveMonthlyUsd,
      resetOffsetMonthlyUsd,
      inQuotaUsd: Number.isFinite(inQuotaUsdRaw) ? inQuotaUsdRaw : 0,
      overageUsd: Number.isFinite(overageUsdRaw) ? overageUsdRaw : 0,
      thirdPartyUsd: Number.isFinite(thirdPartyUsdRaw) ? thirdPartyUsdRaw : 0,
      weeklyInQuotaUsd,
      effectiveWeeklyUsd,
      resetOffsetWeeklyUsd,
      weekKey: targetWeek,
      wtu: Number.isFinite(wtu) ? wtu : 0,
      tokens: Number.isFinite(tokens) ? tokens : 0,
      calls: Number.isFinite(calls) ? calls : 0,
      state,
      capReason,
      principalKind,
      cooldownUntil: cooldownUntil ? String(cooldownUntil) : '',
      updatedAt: updatedAt ? String(updatedAt) : '',
    });
  }
  rows.sort((a, b) => {
    if (b.usd !== a.usd) return b.usd - a.usd;
    return a.user.localeCompare(b.user);
  });
  return rows;
}

export function classifySourceStatus(res, okLabel = 'Live') {
  if (res && res.ok) return { ok: true, statusLabel: okLabel, error: '' };
  const err = String((res && res.error) || 'Unavailable');
  if (isTlsCertErrorMessage(err)) {
    return { ok: false, statusLabel: 'TLS Cert Error', error: `${err} (Trust agency Root CA at ~/.gemini/config/.corp-ca.pem or C:\\ProgramData\\Google\\corp-ca.pem)` };
  }
  if (/serviceusage\.services\.use|USER_PROJECT_DENIED|billing project/i.test(err)) {
    return { ok: false, statusLabel: 'Permission Needed', error: `Missing roles/serviceusage.serviceUsageConsumer on project (${err})` };
  }
  if (/not found|404|not linked/i.test(err)) return { ok: false, statusLabel: 'Not Configured', error: err };
  if (/permission|denied|403|unauthorized/i.test(err)) return { ok: false, statusLabel: 'Permission Needed', error: err };
  if (/disabled|has not been used|not enabled/i.test(err)) return { ok: false, statusLabel: 'API Disabled', error: err };
  return { ok: false, statusLabel: 'Unavailable', error: err };
}

export async function fetchLiveProjectDashboards(projectId, windowDays = 30) {
  const cleanProj = String(projectId || '').trim();
  if (!PROJECT_ID_RE.test(cleanProj)) {
    return { ok: false, status: 400, error: 'Valid GCP projectId is required.' };
  }
  const days = [7, 30, 90].includes(Number(windowDays)) ? Number(windowDays) : 30;

  let auth = await resolveAdminAccessToken({ forceRefresh: false });
  if (!auth || !auth.token) {
    return {
      ok: false,
      status: 401,
      errorKind: (auth && auth.errorKind) || 'no_auth_session',
      error: (auth && auth.error) || 'No active gcloud or ADC session detected. Run gcloud auth login (or deploy the read-only Admin Dashboards web app on Cloud Run + IAP for zero workstation setup).',
      authDiagnostics: (auth && auth.diagnostics) || null,
    };
  }

  const encProj = encodeURIComponent(cleanProj);

  async function runParallelBatch(tok) {
    const datasetsPromise = listCandidateBqDatasets(cleanProj, tok);
    return Promise.all([
      Promise.all(DE_ENDPOINTS.map((ep) => fetchDiscoveryLocation(encProj, tok, cleanProj, ep.loc, ep.host))),
      gcpGetJson(`https://cloudbilling.googleapis.com/v1/projects/${encProj}/billingInfo`, tok, cleanProj),
      gcpGetJson(`https://run.googleapis.com/v2/projects/${encProj}/locations/-/services?pageSize=100`, tok, cleanProj),
      gcpPostJson(`https://cloudresourcemanager.googleapis.com/v1/projects/${encProj}:getIamPolicy`, tok, cleanProj, { options: { requestedPolicyVersion: 3 } }),
      gcpGetJson(`https://cloudresourcemanager.googleapis.com/v3/projects/${encProj}`, tok, cleanProj),
      queryTraceAllSpansWithDiscovery(cleanProj, tok, days, datasetsPromise),
      queryBaicTokenomicsWithDiscovery(cleanProj, tok, days, datasetsPromise),
      gcpGetJson(`https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/usage?pageSize=300`, tok, cleanProj),
      gcpGetJson(`https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/status/service`, tok, cleanProj),
      fetchPooledWtuQuota(cleanProj, tok, Date.now()),
    ]);
  }

  let [deByLoc, billRes, runRes, iamRes, crmProjRes, bqTrace, baicTokenomics, userCapsRes, userCapsStatusRes, pooledQuota] = await runParallelBatch(auth.token);

  // Retry once on 401 token expiry
  const any401 = deByLoc.some((d) => [d.dsRes, d.engRes, d.ulRes, d.lcRes].some((r) => r.status === 401)) ||
    [billRes, runRes, iamRes, crmProjRes, userCapsRes, userCapsStatusRes].some((r) => r.status === 401);
  if (any401) {
    cachedAccessToken = null;
    const refreshed = await resolveAdminAccessToken({ forceRefresh: true });
    if (refreshed && refreshed.token !== auth.token) {
      auth = refreshed;
      [deByLoc, billRes, runRes, iamRes, crmProjRes, bqTrace, baicTokenomics, userCapsRes, userCapsStatusRes, pooledQuota] = await runParallelBatch(auth.token);
    }
  }

  const projectNumberResource = crmProjRes.ok && crmProjRes.data && crmProjRes.data.name ? String(crmProjRes.data.name) : '';
  const billingAccountName = billRes.ok && billRes.data && billRes.data.billingEnabled ? String(billRes.data.billingAccountName || '') : '';
  const spendCaps = await fetchProjectSpendCaps(cleanProj, auth.token, billingAccountName, projectNumberResource);

  const checkedAt = new Date().toISOString();
  const nowMs = Date.now();
  const dayMs = 86400 * 1000;

  // 1. Multi-Region Discovery Engine (global + us fail-soft): Deduplicated licenseConfigs & userLicenses
  const lcAnyOk = deByLoc.some((d) => d.lcRes.ok);
  const ulAnyOk = deByLoc.some((d) => d.ulRes.ok);
  const engAnyOk = deByLoc.some((d) => d.engRes.ok);
  const dsAnyOk = deByLoc.some((d) => d.dsRes.ok);

  const lcById = new Map();
  for (const locBatch of deByLoc) {
    const list = locBatch.lcRes.ok && Array.isArray(locBatch.lcRes.data.licenseConfigs) ? locBatch.lcRes.data.licenseConfigs : [];
    for (const c of list) {
      const id = String(c.name || '').split('/').pop() || 'config';
      const isTrial = Boolean(c.freeTrial);
      const tierBase = String(c.subscriptionTier || 'UNSPECIFIED').replace(/^SUBSCRIPTION_TIER_/, '').replace(/_/g, ' ');
      const status = String(c.state || 'UNKNOWN') === 'ACTIVE' ? 'Active' : String(c.state || 'Unknown');
      const cand = {
        id,
        total: Number(c.licenseCount) || 0,
        assigned: 0,
        freeTrial: isTrial,
        tier: isTrial ? `${tierBase} (Free Trial)` : tierBase,
        rawTier: tierBase,
        status,
        locations: [locBatch.loc],
        start: String(c.startDate ? `${c.startDate.year || ''}-${String(c.startDate.month || '').padStart(2, '0')}-${String(c.startDate.day || '').padStart(2, '0')}` : (c.createTime || '').slice(0, 10)) || 'Live',
        renewal: c.endDate ? `Ends ${c.endDate.year || ''}-${String(c.endDate.month || '').padStart(2, '0')}-${String(c.endDate.day || '').padStart(2, '0')}` : String(c.subscriptionTerm || '').replace(/^SUBSCRIPTION_TERM_/, ''),
      };
      const prev = lcById.get(id);
      if (!prev) {
        lcById.set(id, cand);
      } else {
        const mergedLocs = Array.from(new Set([...prev.locations, locBatch.loc]));
        if (prev.status !== 'Active' && cand.status === 'Active') {
          lcById.set(id, { ...cand, locations: mergedLocs });
        } else {
          prev.locations = mergedLocs;
        }
      }
    }
  }
  const subscriptions = Array.from(lcById.values());
  const activeSubscriptions = subscriptions.filter((s) => s.status === 'Active');
  const provisionedSeats = activeSubscriptions.reduce((acc, c) => acc + c.total, 0);
  const trialSeats = activeSubscriptions.filter((s) => s.freeTrial).reduce((acc, c) => acc + c.total, 0);
  const paidSeats = activeSubscriptions.filter((s) => !s.freeTrial).reduce((acc, c) => acc + c.total, 0);
  const editionBreakdown = activeSubscriptions.map((s) => ({
    id: s.id,
    tier: s.rawTier,
    freeTrial: s.freeTrial,
    seats: s.total,
    locations: s.locations,
  }));

  // Deduplicate userLicenses by lowercase userPrincipal across global + us (prefer ASSIGNED & newest lastLoginTime)
  const ulByPrincipal = new Map();
  for (const locBatch of deByLoc) {
    const rawList = locBatch.ulRes.ok && Array.isArray(locBatch.ulRes.data.userLicenses) ? locBatch.ulRes.data.userLicenses : [];
    for (const u of rawList) {
      const principalRaw = String(u.userPrincipal || '(unknown)');
      const key = principalRaw.trim().toLowerCase();
      const stateStr = String(u.licenseAssignmentState || 'UNKNOWN');
      const lcId = String(u.licenseConfig || '').split('/').pop() || '';
      const loginMs = u.lastLoginTime ? Date.parse(u.lastLoginTime) : NaN;
      const loginScore = Number.isFinite(loginMs) ? loginMs : -1;
      const daysSinceLogin = Number.isFinite(loginMs) ? Math.floor((nowMs - loginMs) / dayMs) : null;
      const userState = stateStr !== 'ASSIGNED'
        ? stateStr
        : (daysSinceLogin !== null && daysSinceLogin <= 30 ? 'Active' : (daysSinceLogin !== null ? `Dormant (${daysSinceLogin}d)` : 'Assigned (No Login)'));
      const cand = {
        email: principalRaw,
        license: lcId || stateStr,
        lcId,
        stateStr,
        assigned: String(u.createTime || '').slice(0, 10) || '—',
        lastUsed: u.lastLoginTime ? String(u.lastLoginTime).slice(0, 10) : 'Never',
        state: userState,
        daysSinceLogin,
        _loginScore: loginScore,
        locations: [locBatch.loc],
      };
      const prev = ulByPrincipal.get(key);
      if (!prev) {
        ulByPrincipal.set(key, cand);
      } else {
        const mergedLocs = Array.from(new Set([...prev.locations, locBatch.loc]));
        const candWins =
          (cand.stateStr === 'ASSIGNED' && prev.stateStr !== 'ASSIGNED') ||
          (cand.stateStr === prev.stateStr && cand._loginScore > prev._loginScore);
        if (candWins) {
          ulByPrincipal.set(key, { ...cand, locations: mergedLocs });
        } else {
          prev.locations = mergedLocs;
        }
      }
    }
  }

  const assignedByConfig = new Map();
  let assignedSeats = 0;
  let active30dUsers = 0;
  let active90dUsers = 0;
  const users = Array.from(ulByPrincipal.values()).map((u) => {
    if (u.stateStr === 'ASSIGNED') {
      assignedSeats++;
      if (u.lcId) assignedByConfig.set(u.lcId, (assignedByConfig.get(u.lcId) || 0) + 1);
    }
    if (u.daysSinceLogin !== null && u.daysSinceLogin <= 30) active30dUsers++;
    if (u.daysSinceLogin !== null && u.daysSinceLogin <= 90) active90dUsers++;
    return {
      email: u.email,
      license: u.license,
      assigned: u.assigned,
      lastUsed: u.lastUsed,
      state: u.state,
      daysSinceLogin: u.daysSinceLogin,
      locations: u.locations,
    };
  });

  subscriptions.forEach((s) => {
    s.assigned = assignedByConfig.get(s.id) || 0;
  });

  // 2. Multi-Region Discovery Engine: Union Engines & Data Stores keyed by `<loc>:<id>`
  const dsToEngines = new Map();
  const enginesByKey = new Map();
  for (const locBatch of deByLoc) {
    const rawEngines = locBatch.engRes.ok && Array.isArray(locBatch.engRes.data.engines) ? locBatch.engRes.data.engines : [];
    for (const e of rawEngines) {
      const id = String(e.name || '').split('/').pop() || 'engine';
      const key = `${locBatch.loc}:${id}`;
      const displayName = String(e.displayName || id);
      const dsIds = Array.isArray(e.dataStoreIds) ? e.dataStoreIds : [];
      for (const dsId of dsIds) {
        const dsKey = `${locBatch.loc}:${dsId}`;
        if (!dsToEngines.has(dsKey)) dsToEngines.set(dsKey, []);
        dsToEngines.get(dsKey).push(displayName);
      }
      enginesByKey.set(key, {
        key,
        id,
        location: locBatch.loc,
        displayName,
        solutionType: String(e.solutionType || '').replace(/^SOLUTION_TYPE_/, ''),
        dataStoreCount: dsIds.length,
        createdAt: String(e.createTime || '').slice(0, 10),
      });
    }
  }
  const engines = Array.from(enginesByKey.values());

  const storesByKey = new Map();
  let sdpProtectedCount = 0;
  for (const locBatch of deByLoc) {
    const rawStores = locBatch.dsRes.ok && Array.isArray(locBatch.dsRes.data.dataStores) ? locBatch.dsRes.data.dataStores : [];
    for (const d of rawStores) {
      const id = String(d.name || '').split('/').pop() || 'datastore';
      const key = `${locBatch.loc}:${id}`;
      const hasSdp = Boolean(d.dataProtectionPolicy && Object.keys(d.dataProtectionPolicy).length > 0);
      if (hasSdp) sdpProtectedCount++;
      const attachedEngines = (dsToEngines.get(key) || []).join(', ') || 'Unattached';
      storesByKey.set(key, {
        key,
        name: String(d.displayName || id),
        id,
        location: locBatch.loc,
        connector: String(d.industryVertical || 'GENERIC'),
        docs: null,
        aclMode: hasSdp ? 'SDP Protected' : 'Standard ACL',
        sdpProtected: hasSdp,
        engines: attachedEngines,
        syncStatus: attachedEngines === 'Unattached' ? 'Unattached' : 'Active',
        lastSync: String(d.createTime || '').slice(0, 10) || checkedAt.slice(0, 10),
      });
    }
  }
  const dataStores = Array.from(storesByKey.values());

  const apiOkLocations = deByLoc.filter((b) => b.dsRes.ok || b.engRes.ok || b.ulRes.ok || b.lcRes.ok).map((b) => b.loc);
  const locationsWithData = deByLoc.filter((b) => {
    const dsN = b.dsRes.ok && Array.isArray(b.dsRes.data.dataStores) ? b.dsRes.data.dataStores.length : 0;
    const engN = b.engRes.ok && Array.isArray(b.engRes.data.engines) ? b.engRes.data.engines.length : 0;
    const lcN = b.lcRes.ok && Array.isArray(b.lcRes.data.licenseConfigs) ? b.lcRes.data.licenseConfigs.length : 0;
    const ulN = b.ulRes.ok && Array.isArray(b.ulRes.data.userLicenses) ? b.ulRes.data.userLicenses.length : 0;
    return dsN + engN + lcN + ulN > 0;
  }).map((b) => b.loc);
  const activeLocations = locationsWithData.length > 0 ? locationsWithData : apiOkLocations;

  // 3. Cloud Run v2 Services & IAM Policy Posture
  const rawServices = runRes.ok && Array.isArray(runRes.data.services) ? runRes.data.services : [];
  let iapEnabledCount = 0;
  let defaultComputeSaServices = 0;
  let unauthenticatedServices = 0;
  const cloudRunServices = rawServices.map((s) => {
    const parts = String(s.name || '').split('/');
    const svcName = parts[parts.length - 1] || 'service';
    const loc = parts[3] || '';
    const iapEnabled = Boolean(s.iapEnabled || (s.annotations && s.annotations['run.googleapis.com/iap-enabled'] === 'true'));
    const sa = (s.template && s.template.serviceAccount) || '';
    const usesDefaultSa = !sa || sa.endsWith('-compute@developer.gserviceaccount.com');
    const ingressStr = String(s.ingress || '').replace(/^INGRESS_TRAFFIC_/, '');
    if (iapEnabled) iapEnabledCount++;
    if (usesDefaultSa) defaultComputeSaServices++;
    if (!iapEnabled && ingressStr === 'ALL') unauthenticatedServices++;
    return {
      name: svcName,
      region: loc,
      sa: sa || '(default compute SA)',
      auth: iapEnabled ? 'IAP Enabled' : `Ingress: ${ingressStr || 'DEFAULT'}`,
      iapEnabled,
      usesDefaultSa,
      status: !usesDefaultSa && iapEnabled ? 'Compliant' : 'Review',
    };
  });

  const bindings = iamRes.ok && Array.isArray(iamRes.data.bindings) ? iamRes.data.bindings : [];
  let ownerBindings = 0;
  let editorBindings = 0;
  let saAdminBindings = 0;
  for (const b of bindings) {
    const cnt = Array.isArray(b.members) ? b.members.length : 0;
    if (b.role === 'roles/owner') ownerBindings += cnt;
    else if (b.role === 'roles/editor') editorBindings += cnt;
    else if (b.role === 'roles/iam.serviceAccountAdmin') saAdminBindings += cnt;
  }
  const primitiveRoles = ownerBindings + editorBindings;

  // 4. BigQuery _AllSpans Telemetry
  const sumRow = bqTrace.sumRes.ok && bqTrace.sumRes.rows[0] && Array.isArray(bqTrace.sumRes.rows[0].f) ? bqTrace.sumRes.rows[0].f : null;
  const traceLive = Boolean(bqTrace.sumRes.ok);
  const totalOtelSpans = sumRow ? Number(sumRow[0]?.v || 0) : 0;
  const llmSpans = sumRow ? Number(sumRow[1]?.v || 0) : 0;
  const agentSpans = sumRow ? Number(sumRow[2]?.v || 0) : 0;
  const connectorSpans = sumRow ? Number(sumRow[3]?.v || 0) : 0;
  const toolSpans = sumRow ? Number(sumRow[4]?.v || 0) : 0;
  const mcpSpans = sumRow ? Number(sumRow[5]?.v || 0) : 0;
  const topOperations = bqTrace.topOpsRes.ok
    ? bqTrace.topOpsRes.rows.map((r) => ({
        name: String(r.f?.[0]?.v || 'unknown'),
        calls: Number(r.f?.[1]?.v || 0),
        pct: totalOtelSpans > 0 ? Math.min(100, Math.round((Number(r.f?.[1]?.v || 0) / totalOtelSpans) * 100)) : 0,
      }))
    : [];
  const dailyRows = bqTrace.dailyRes && bqTrace.dailyRes.ok ? bqTrace.dailyRes.rows : [];
  const dailyTotalSeries = dailyRows.map((r) => Number(r.f?.[1]?.v || 0));
  const dailyLlmSeries = dailyRows.map((r) => Number(r.f?.[2]?.v || 0));
  const dailyToolSeries = dailyRows.map((r) => Number(r.f?.[3]?.v || 0));
  const geModels = bqTrace.modelsRes && bqTrace.modelsRes.ok
    ? bqTrace.modelsRes.rows.map((r) => {
        const inp = Number(r.f?.[2]?.v || 0);
        const out = Number(r.f?.[3]?.v || 0);
        return {
          model: String(r.f?.[0]?.v || 'unknown'),
          calls: Number(r.f?.[1]?.v || 0),
          inputTokens: inp,
          outputTokens: out,
          totalTokens: inp + out,
          status: 'Live _AllSpans',
        };
      })
    : [];
  const geSpanTokens = geModels.reduce((acc, m) => acc + m.totalTokens, 0);

  // 5. Billing Info
  const billingEnabled = Boolean(billRes.ok && billRes.data.billingEnabled);
  const billingAccount = billRes.ok ? String(billRes.data.billingAccountName || '').replace(/^billingAccounts\//, '') : '';

  const discoveryOk = dsAnyOk || engAnyOk || ulAnyOk || lcAnyOk;
  const runIamOk = runRes.ok || iamRes.ok;
  const locSummaryStr = activeLocations.length ? activeLocations.join(' + ') : 'global + us';
  const firstDeOk = deByLoc.map((b) => b.lcRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.ulRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.engRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.dsRes).find((r) => r.ok) ||
    deByLoc[0].lcRes ||
    deByLoc[0].dsRes;
  const firstDeErr = deByLoc.map((b) => b.lcRes.error || b.ulRes.error || b.dsRes.error).find(Boolean) || 'Discovery Engine API unavailable';

  const userCapsService = parseUserCapsStatusDoc(userCapsStatusRes, nowMs);
  const billingTimezone = userCapsService.billingTimezone || 'America/Los_Angeles';
  const currentMonthUtc = userCapsService.currentMonth || formatBillingMonthTz(nowMs, billingTimezone);
  const userCapsRows = parseUserCapsDocuments(userCapsRes, currentMonthUtc, userCapsService.currentWeekKey);
  const userCapsCapped = userCapsRows.filter((r) => r.state === 'capped').length;
  const userCapsCooldown = userCapsRows.filter((r) => r.state === 'cooldown').length;
  const userCapsTotalUsd = Number(userCapsRows.reduce((acc, r) => acc + r.usd, 0).toFixed(4));
  const userCapsTotalEffectiveUsd = Number(userCapsRows.reduce((acc, r) => acc + r.effectiveMonthlyUsd, 0).toFixed(4));
  const userCapsOk = Boolean(userCapsRes && userCapsRes.ok);
  const userCapsModeDesc = userCapsService.mode === 'enforce'
    ? 'blocking is on'
    : (userCapsService.mode === 'monitor' ? 'metering only (nobody is blocked)' : 'mode: unknown');
  const userCapsStatusLabel = !userCapsOk
    ? 'Not Configured'
    : userCapsService.stale
      ? 'service not reporting'
      : (userCapsService.mode === 'enforce' ? 'Blocking On' : (userCapsService.mode === 'monitor' ? 'Metering Only' : 'Mode Unknown'));
  const userCapsCapSuffix = userCapsService.monthlyCapUsd !== null ? ` · default cap $${userCapsService.monthlyCapUsd}` : '';
  const userCapsWeeklySuffix = userCapsService.weeklyQuotaCapUsd !== null ? ` · weekly cap $${userCapsService.weeklyQuotaCapUsd}` : '';
  const userCapsStaleSuffix = userCapsService.stale ? ' · service not reporting' : '';

  const seatPermErr = deByLoc.map((b) => (!b.lcRes.ok ? b.lcRes.error : '') || (!b.ulRes.ok ? b.ulRes.error : '')).find((e) => /permission|denied|403|serviceusage/i.test(String(e || '')));
  const deSeatsPartial = discoveryOk && !lcAnyOk && !ulAnyOk && Boolean(seatPermErr);
  const deClassified = deSeatsPartial
    ? { ok: true, statusLabel: 'Partial', error: seatPermErr }
    : classifySourceStatus(firstDeOk, 'Live');

  const telemetrySources = {
    discoveryEngine: {
      label: 'Discovery Engine',
      ...deClassified,
      activeLocations,
      detail: discoveryOk
        ? (deSeatsPartial
            ? `${engines.length} engines · ${dataStores.length} stores (${locSummaryStr}) · Seat list requires roles/viewer + roles/serviceusage.serviceUsageConsumer (discoveryengine.viewer omits license lists)`
            : `${provisionedSeats} provisioned · ${assignedSeats} assigned · ${engines.length} engines · ${dataStores.length} stores (${locSummaryStr})`)
        : (firstDeErr + (/permission|denied|403/i.test(firstDeErr) ? ' — verify roles/viewer + roles/serviceusage.serviceUsageConsumer (discoveryengine.viewer omits license lists)' : '')),
    },
    cloudRunAndIam: {
      label: 'Cloud Run & IAM',
      ok: runIamOk,
      statusLabel: runRes.ok && iamRes.ok ? 'Live' : runIamOk ? 'Partial' : classifySourceStatus(runRes).statusLabel,
      error: !runRes.ok ? runRes.error : (!iamRes.ok ? iamRes.error : ''),
      detail: runIamOk
        ? `${cloudRunServices.length} Cloud Run (${iapEnabledCount} IAP) · ${primitiveRoles} primitive IAM`
        : (runRes.error || iamRes.error || 'Cloud Run / IAM API unavailable'),
    },
    traceBigQuery: {
      label: 'Trace -> BQ _AllSpans',
      ok: traceLive,
      statusLabel: traceLive ? 'Live' : 'Not Configured',
      error: traceLive ? '' : (bqTrace.sumRes.error || `${bqTrace.tablePath} not linked`),
      bqTable: bqTrace.tablePath,
      maximumBytesBilled: BQ_MAX_BYTES_BILLED,
      detail: traceLive
        ? `${totalOtelSpans.toLocaleString('en-US')} spans (${days}d · ${bqTrace.datasetId}._AllSpans)`
        : `${bqTrace.tablePath} not linked`,
    },
    billing: {
      label: 'Billing',
      ...classifySourceStatus(billRes, billingEnabled ? 'Live (Active)' : 'Live (Disabled)'),
      billingEnabled,
      billingAccount,
      detail: billRes.ok
        ? (billingEnabled ? `Billing Active${billingAccount ? ` (${billingAccount})` : ''}` : 'Billing Disabled on Project')
        : (billRes.error || 'Cloud Billing API unavailable'),
    },
    pooledWtu: {
      label: 'Pooled WTU (ratev2)',
      ok: Boolean(pooledQuota && (pooledQuota.available || pooledQuota.status === 'no-data')),
      statusLabel: pooledQuota && pooledQuota.available
        ? 'Live'
        : (pooledQuota && pooledQuota.status === 'no-data' ? 'Idle (0 WTU)' : 'Permission Needed'),
      error: (pooledQuota && !pooledQuota.available && pooledQuota.error) || '',
      detail: pooledQuota && pooledQuota.available
        ? `${Number(pooledQuota.overallUtilizationPct || 0).toFixed(2)}% pooled (${pooledQuota.tiers.length} tier/loc)`
        : (pooledQuota && pooledQuota.status === 'no-data'
            ? 'Monitoring API live · 0 ratev2 WTU samples in last 7d'
            : ((pooledQuota && pooledQuota.error) || 'Grant roles/monitoring.viewer for ratev2 pooled WTU countdown')),
    },
    userCaps: {
      label: 'User Caps',
      ok: userCapsOk,
      statusLabel: userCapsStatusLabel,
      error: '',
      detail: userCapsOk
        ? `${userCapsRows.length} user(s) (${currentMonthUtc}) · ${userCapsModeDesc}${userCapsCapSuffix}${userCapsWeeklySuffix}${userCapsStaleSuffix}`
        : 'Server-side per-user caps not set up (/admin-user-spend-caps)',
    },
  };

  const listPupm = 30;
  const pooledQuotaUsd = paidSeats * listPupm;
  const inferredMau = ulAnyOk ? active30dUsers : 0;
  const baicSummary = (baicTokenomics && baicTokenomics.summary) || {
    uniqueUsers: 0, totalCalls: 0, totalInputTokens: 0, totalCachedTokens: 0, cacheHitPct: 0,
    totalOutputTokens: 0, totalThoughtsTokens: 0, totalTokens: 0, totalWtu: 0, totalEstPaygUsd: 0,
    estCacheSavingsUsd: 0, anthropicTokens: 0, anthropicSpendUsd: 0, anthropicCalls: 0, quotaTypes: [],
  };
  const combinedTokens = baicSummary.totalTokens + geSpanTokens;

  const snapshot = {
    projectId: cleanProj,
    region: rawServices[0]?.region || 'us-east4',
    sampleData: false,
    liveSource: 'gcp-rest-live',
    generatedAt: checkedAt.slice(0, 19).replace('T', ' ') + ' UTC',
    checkedAt,
    auditCompleted: iamRes.ok || runRes.ok,
    timeRange: `Last ${days} days (Live GCP REST)`,
    windowDays: days,
    telemetrySources,
    liveMeta: {
      authSource: auth.source,
      windowDays: days,
      maximumBytesBilled: BQ_MAX_BYTES_BILLED,
      bqTable: bqTrace.tablePath,
      activeLocations,
    },
    funnel: {
      provisioned: lcAnyOk ? provisionedSeats : null,
      active: ulAnyOk ? assignedSeats : null,
      mau: ulAnyOk ? inferredMau : null,
      active90d: ulAnyOk ? active90dUsers : null,
    },
    zones: {
      zone1LocalPreviews: null,
      zone2InternalApps: cloudRunServices.length,
      zone3StagingGraduates: null,
    },
    devTools: {
      available: traceLive,
      error: telemetrySources.traceBigQuery.error,
      datasetId: bqTrace.datasetId,
      bqTable: bqTrace.tablePath,
      hau: null,
      dau: ulAnyOk ? active30dUsers : null,
      wau: null,
      mau: ulAnyOk ? inferredMau : null,
      totalOtelSpans,
      llmSpans,
      agentSpans,
      connectorSpans,
      toolSpans,
      mcpSpans,
      hauSeries: [],
      dauSeries: [],
      wauSeries: [],
      mauSeries: [],
      totalTokensSum: traceLive ? `${totalOtelSpans.toLocaleString('en-US')} spans` : 'Not Configured',
      contextCacheHitPct: null,
      dailyTokensSeries: [],
      cacheHitSeries: [],
      tokensByType: null,
      tokensByQuota: null,
      dailyApiCalls: llmSpans,
      dailyToolCalls: toolSpans + connectorSpans + mcpSpans,
      dailyToolCallsAccepted: toolSpans + mcpSpans,
      apiCallsSeries: dailyTotalSeries,
      toolCallsSeries: dailyLlmSeries,
      toolAcceptedSeries: dailyToolSeries,
      topSkills: topOperations,
    },
    usageSpend: {
      location: locSummaryStr,
      billingEnabled,
      billingAccount,
      dailyResetNote: `Live read-only snapshot from ${cleanProj} across Discovery Engine (${locSummaryStr}), Cloud Billing, Cloud Run v2. Run BigQuery billing export for SKU-level dollar breakdowns.`,
      monthlyBudgetFloorUsd: 3500,
      mtdSpendUsd: null,
      projectedMonthEndUsd: null,
      costPerActiveBuilderUsd: null,
      pooledLayers: [
        {
          layer: 'Gemini Enterprise Pooled Licenses (Live Discovery Engine)',
          items: activeSubscriptions.length
            ? activeSubscriptions.map((s) => ({
                name: `${s.tier} (${s.id})`,
                used: s.assigned,
                limit: Math.max(1, s.total),
                unit: 'seats assigned',
              }))
            : [{ name: 'Active License Configs', used: 0, limit: 1, unit: lcAnyOk ? 'none configured' : 'API unavailable' }],
        },
        {
          layer: 'Live Infrastructure & Trace Telemetry Guardrails',
          items: [
            { name: 'Cloud Run Services with IAP', used: iapEnabledCount, limit: Math.max(1, cloudRunServices.length), unit: 'services' },
            { name: 'BigQuery _AllSpans Cap Per Query', used: bqTrace.sumRes.totalBytesProcessed || 0, limit: BQ_MAX_BYTES_BILLED, unit: 'bytes' },
          ],
        },
      ],
      byService: [
        { service: 'Cloud Billing Status', costUsd: null, statusText: billingEnabled ? `Enabled (${billingAccount || 'Linked'})` : (billRes.ok ? 'Disabled' : telemetrySources.billing.statusLabel), note: 'Live billingInfo check' },
        { service: 'Discovery Engine Licenses', costUsd: pooledQuotaUsd, statusText: paidSeats > 0 ? `${paidSeats} paid × $${listPupm} list PUPM est.` : `${trialSeats} Free Trial ($0 paid pool)`, note: `${activeSubscriptions.length} active config(s)` },
        { service: 'Cloud Run Services', costUsd: null, statusText: `${cloudRunServices.length} deployed (${iapEnabledCount} IAP)`, note: `${defaultComputeSaServices} default Compute SA` },
      ],
    },
    managedUsers: {
      available: ulAnyOk,
      autoAssignLicenses: activeSubscriptions.length > 0,
      autoAssignSubId: activeSubscriptions[0]?.id || '',
      autoUpdateExpired: false,
      subscriptions,
      users,
      cohorts: [],
    },
    dataStores,
    discoveryEngines: engines,
    security: {
      cmekStatus: iamRes.ok ? 'Checked via IAM & DS Policy' : 'Pending Check',
      authMode: iapEnabledCount > 0 ? `${iapEnabledCount}/${cloudRunServices.length} Cloud Run IAP` : (runRes.ok ? 'No IAP Services Detected' : 'Pending Check'),
      resourceAccessControl: sdpProtectedCount > 0 ? `${sdpProtectedCount}/${dataStores.length} SDP Protected` : `${cloudRunServices.length} Cloud Run Services`,
      primitiveRoles,
      ownerBindings,
      editorBindings,
      saAdminBindings,
      defaultComputeSaServices,
      unauthenticatedServices,
      userManagedSaKeys: null,
      orgPoliciesEnforced: null,
      wifPoolSingleProvider: null,
      sharepointReadOnly: null,
      cloudRunServices,
    },
    tokenomics: {
      seats: provisionedSeats,
      paidSeats,
      trialSeats,
      editionBreakdown,
      listPupmUsd: listPupm,
      pooledQuotaUsd,
      mtdPoolBurnUsd: baicSummary.totalEstPaygUsd > 0 ? baicSummary.totalEstPaygUsd : null,
      thinkingMeterUsd: null,
      vmSandboxMeterUsd: null,
      paygoAboveQuotaEnabled: Boolean(spendCaps.aiplatformCap),
      allow3pModels: baicSummary.anthropicCalls > 0,
      claudePaygoUsd: baicSummary.anthropicSpendUsd,
      anthropicTokens: baicSummary.anthropicTokens,
      anthropicCalls: baicSummary.anthropicCalls,
      combinedTokens,
      geSpanTokens,
      baicTokenomics,
      geModels,
      spendCaps,
      pooledQuota,
      userCaps: {
        available: userCapsOk,
        status: userCapsOk ? 'configured' : 'not-set-up',
        database: 'agy-spend-caps',
        collection: 'usage',
        currentMonth: currentMonthUtc,
        billingTimezone,
        currentWeekKey: userCapsService.currentWeekKey,
        weeklyWindowStart: userCapsService.weeklyWindowStart,
        weeklyWindowResetAt: userCapsService.weeklyWindowResetAt,
        enforcementBackend: userCapsService.enforcementBackend,
        mode: userCapsService.mode,
        monthlyCapUsd: userCapsService.monthlyCapUsd,
        weeklyQuotaCapUsd: userCapsService.weeklyQuotaCapUsd,
        velocityCapUsd: userCapsService.velocityCapUsd,
        costBasis: userCapsService.costBasis,
        adminUnblockEnabled: userCapsService.adminUnblockEnabled,
        updatedAt: userCapsService.updatedAt,
        stale: userCapsService.stale,
        serviceStatusAvailable: userCapsService.available,
        rows: userCapsRows,
        summary: {
          month: currentMonthUtc,
          totalUsers: userCapsRows.length,
          totalUsd: userCapsTotalUsd,
          totalEffectiveUsd: userCapsTotalEffectiveUsd,
          cappedCount: userCapsCapped,
          cooldownCount: userCapsCooldown,
        },
      },
      monthlyCloudFloorUsd: (spendCaps.cloudRunCap && spendCaps.cloudRunCap.amountUsd) || 3500,
      perUserSoftCapUsd: 35,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (Max/High/Med/Low)', enabled: baicSummary.anthropicCalls > 0 },
        { name: 'Claude Sonnet 5.5 (Max/High/Med/Low)', enabled: baicSummary.anthropicCalls > 0 },
      ],
      models: geModels,
    },
  };

  return {
    ok: true,
    status: 200,
    projectId: cleanProj,
    windowDays: days,
    checkedAt,
    telemetrySources,
    liveMeta: snapshot.liveMeta,
    snapshot,
  };
}
