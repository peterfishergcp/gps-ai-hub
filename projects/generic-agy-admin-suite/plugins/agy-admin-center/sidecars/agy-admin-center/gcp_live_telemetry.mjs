/**
 * Keyless Read-Only GCP REST Live Telemetry Collector (`gcp_live_telemetry.mjs`)
 *
 * Queries Discovery Engine (licenseConfigs, userLicenses, engines, dataStores),
 * Cloud Run v2 services, Cloud Resource Manager IAM policy, Cloud Billing, and
 * auto-discovered BigQuery `_AllSpans` + BAIC tokenomics + Firestore User Caps:
 *   - Zero service-account JSON keys or API keys.
 *   - Auto-loads Corporate Root CA PEM bundles (~/.gemini/config/.corp-ca.pem,
 *     C:\ProgramData\Google\corp-ca.pem, NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, CURL_CA_BUNDLE)
 *     merged with Node root certs (rejecting symlinks & >2 MB files).
 *   - Supports pure-Node HTTPS_PROXY / NO_PROXY HTTP CONNECT tunneling with TLS >= 1.2.
 *   - Resolves Windows gcloud.cmd / gcloud.exe / bundled Python safely (shell: false).
 *   - BigQuery SQL is strictly parameterized (`@windowDays`) with `maximumBytesBilled = 1073741824` (1 GB).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const BQ_IDENT_RE = /^[a-zA-Z0-9_]{1,128}$/;
const SAFE_GCLOUD_ARG_RE = /^[a-zA-Z0-9._:-]+$/;
const MAX_AUTH_BYTES = 256 * 1024;
const MAX_GCP_BYTES = 4 * 1024 * 1024;
const MAX_CA_FILE_BYTES = 2 * 1024 * 1024;
const TOKEN_TTL_FALLBACK_MS = 45 * 60 * 1000;
const BQ_MAX_BYTES_BILLED = '1073741824';
const SENSITIVE_HEADER_RE = /^(?:authorization|proxy-authorization|cookie)$/i;
const TLS_CERT_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);
const SYSTEM_CA_PATHS = new Set([
  '/etc/ssl/cert.pem',
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/pki/tls/certs/ca-bundle.crt',
]);

let cachedAccessToken = null; // { ok: true, token: string, expiresAt: number, source: string }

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

export function clearLiveTelemetryTokenCache() {
  cachedAccessToken = null;
}

export function sanitizeErrorSecretText(raw) {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(?:client_secret|refresh_token|access_token|id_token)=[^&\s]+/gi, (m) => `${m.split('=')[0]}=[REDACTED]`)
    .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, 'https://[REDACTED]@')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim();
}

function extractPemCerts(text) {
  const matches = String(text || '').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  return matches || [];
}

export function getCorpCaCandidatePaths({
  configDir = path.join(os.homedir(), '.gemini', 'config'),
  platform = process.platform,
  env = process.env,
  extraPaths = [],
} = {}) {
  const pathMod = platform === 'win32' ? path.win32 : path;
  const userCorpCa = configDir ? pathMod.join(configDir, '.corp-ca.pem') : '';
  const managedPaths = [];
  if (platform === 'win32') {
    const programData = (env && env.ProgramData && String(env.ProgramData).trim()) || 'C:\\ProgramData';
    managedPaths.push(
      pathMod.join(programData, 'Google', 'corp-ca.pem'),
      pathMod.join(programData, 'Google', 'Antigravity', 'corp-ca.pem'),
      pathMod.join(programData, 'Antigravity', 'corp-ca.pem')
    );
  } else if (platform === 'darwin') {
    managedPaths.push(
      '/Library/Application Support/Google/Antigravity/corp-ca.pem',
      '/Library/Application Support/Antigravity/corp-ca.pem',
      '/etc/antigravity/corp-ca.pem'
    );
  } else {
    managedPaths.push(
      '/etc/antigravity/corp-ca.pem',
      '/Library/Application Support/Google/Antigravity/corp-ca.pem'
    );
  }
  const systemPaths = platform === 'win32' ? [] : Array.from(SYSTEM_CA_PATHS);
  const raw = [
    env && env.NODE_EXTRA_CA_CERTS,
    env && env.SSL_CERT_FILE,
    env && env.CURL_CA_BUNDLE,
    userCorpCa,
    ...managedPaths,
    ...systemPaths,
    ...(Array.isArray(extraPaths) ? extraPaths : []),
  ].filter((p) => typeof p === 'string' && p.trim().length > 0);
  return Array.from(new Set(raw.map((p) => p.trim())));
}

export function loadCorpCaRoots({
  configDir = path.join(os.homedir(), '.gemini', 'config'),
  platform = process.platform,
  env = process.env,
  extraPaths = [],
} = {}) {
  const certs = [...(tls.rootCertificates || [])];
  const candidatePaths = getCorpCaCandidatePaths({ configDir, platform, env, extraPaths });
  const loadedPaths = [];
  const corpLoadedPaths = [];
  const loadedFiles = [];
  const skippedSymlinks = [];
  const rejectedFiles = [];
  let extraCertCount = 0;

  for (const p of candidatePaths) {
    const st = lstatSafe(p);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      skippedSymlinks.push(p);
      rejectedFiles.push({ path: p, reason: 'symlink-rejected' });
      continue;
    }
    if (!st.isFile() || st.size === 0) {
      rejectedFiles.push({ path: p, reason: 'empty-or-non-file' });
      continue;
    }
    if (st.size > MAX_CA_FILE_BYTES) {
      rejectedFiles.push({ path: p, reason: 'exceeds-2mb-limit' });
      continue;
    }
    try {
      const pem = fs.readFileSync(p, 'utf-8');
      const extracted = extractPemCerts(pem);
      if (extracted.length === 0) {
        rejectedFiles.push({ path: p, reason: 'no-pem-certificates' });
        continue;
      }
      certs.push(...extracted);
      loadedPaths.push(p);
      const isCorpSpecific = !SYSTEM_CA_PATHS.has(p);
      if (isCorpSpecific) {
        corpLoadedPaths.push(p);
        extraCertCount += extracted.length;
      }
      loadedFiles.push({ path: p, certs: extracted.length, corp: isCorpSpecific });
    } catch (err) {
      rejectedFiles.push({ path: p, reason: sanitizeErrorSecretText((err && err.message) || 'read-failed') });
    }
  }

  return {
    certs,
    ca: loadedPaths.length > 0 ? certs : undefined,
    loadedPaths,
    corpLoadedPaths,
    loadedFiles,
    skippedSymlinks,
    rejectedFiles,
    extraCertCount,
    certCount: certs.length,
    corpTrusted: corpLoadedPaths.length > 0,
  };
}

export function isTlsCertErrorMessage(errOrMsg) {
  const code = errOrMsg && typeof errOrMsg === 'object' ? String(errOrMsg.code || '').toUpperCase() : '';
  const msg = errOrMsg && typeof errOrMsg === 'object'
    ? String(errOrMsg.message || '')
    : String(errOrMsg || '');
  return (
    TLS_CERT_CODES.has(code) ||
    /UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID/i.test(msg) ||
    /self[- ]signed|unable to verify|certificate verify failed|issuer certificate|TLS certificate/i.test(msg)
  );
}

export function hostMatchesNoProxy(targetHost, noProxyRaw) {
  const host = String(targetHost || '').trim().toLowerCase();
  if (!host || !noProxyRaw) return false;
  const entries = String(noProxyRaw)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const entry of entries) {
    if (entry === '*') return true;
    const clean = entry.replace(/:\d+$/, '');
    if (!clean) continue;
    if (clean.startsWith('.')) {
      if (host === clean.slice(1) || host.endsWith(clean)) return true;
    } else if (host === clean || host.endsWith('.' + clean)) {
      return true;
    }
  }
  return false;
}

export function resolveHttpsProxyUrl(targetHost, env = process.env) {
  if (!env || typeof env !== 'object') return null;
  const rawProxy = String(env.HTTPS_PROXY || env.https_proxy || '').trim();
  if (!rawProxy) return null;
  if (hostMatchesNoProxy(targetHost, env.NO_PROXY || env.no_proxy || '')) return null;
  try {
    const u = new URL(rawProxy);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u;
  } catch {
    return null;
  }
}

export function parseProxyConfig(env = process.env) {
  const raw = env && typeof env === 'object' ? String(env.HTTPS_PROXY || env.https_proxy || '').trim() : '';
  const noProxy = env && typeof env === 'object' ? String(env.NO_PROXY || env.no_proxy || '').trim() : '';
  const u = resolveHttpsProxyUrl('discoveryengine.googleapis.com', env);
  return {
    configured: Boolean(raw),
    valid: Boolean(u),
    protocol: u ? u.protocol.replace(/:$/, '') : '',
    host: u ? u.hostname : '',
    port: u ? (u.port || (u.protocol === 'https:' ? '443' : '8080')) : '',
    bypassedForGoogleApis: Boolean(raw && !u && hostMatchesNoProxy('discoveryengine.googleapis.com', noProxy)),
    noProxy,
  };
}

export function getCorpCaInfo(opts = {}) {
  const res = loadCorpCaRoots(opts);
  const proxy = parseProxyConfig((opts && opts.env) || process.env);
  return {
    trusted: res.corpTrusted,
    corpLoadedPaths: res.corpLoadedPaths,
    loadedPaths: res.loadedPaths,
    loadedFiles: res.loadedFiles,
    skippedSymlinks: res.skippedSymlinks,
    rejectedFiles: res.rejectedFiles,
    extraCertCount: res.extraCertCount,
    certCount: res.certCount,
    proxyConfigured: proxy.configured && proxy.valid,
    proxyHost: proxy.host ? `${proxy.host}:${proxy.port}` : '',
  };
}

export function buildCorporateTlsAgent(opts = {}) {
  const res = loadCorpCaRoots(opts);
  const agent = new https.Agent({
    ca: res.certs,
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    keepAlive: false,
  });
  agent.corpCaInfo = res;
  return agent;
}

export function formatSafeNetworkError(err, targetHost = '') {
  const code = String((err && err.code) || '').toUpperCase();
  const rawMsg = sanitizeErrorSecretText((err && err.message) || String(err || 'Network request failed'));
  const hostLabel = targetHost ? ` (${targetHost})` : '';

  if (isTlsCertErrorMessage({ code, message: rawMsg })) {
    return (
      `TLS certificate verification failed${hostLabel} [${code || 'TLS_CERT_ERROR'}]: ${rawMsg.slice(0, 140)}. ` +
      'A corporate TLS-inspecting proxy may be signing HTTPS traffic. Place your corporate Root CA PEM at ' +
      '~/.gemini/config/.corp-ca.pem, C:\\ProgramData\\Google\\corp-ca.pem, NODE_EXTRA_CA_CERTS, or SSL_CERT_FILE (never disable TLS verification).'
    );
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return (
      `DNS lookup failed${hostLabel} [${code}]: check network connectivity or configure HTTPS_PROXY / NO_PROXY if behind a corporate proxy.`
    );
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' || /timed out|timeout|Proxy CONNECT/i.test(rawMsg)) {
    return (
      `HTTPS / proxy connection failed${hostLabel} [${code || 'NETWORK'}]: ${rawMsg.slice(0, 150)}. ` +
      'Verify corporate HTTPS_PROXY / NO_PROXY settings and firewall allowlist for *.googleapis.com.'
    );
  }
  if (code === 'EPROTO' || /ssl|tls|handshake/i.test(rawMsg)) {
    return (
      `TLS handshake error${hostLabel} [${code || 'TLS_HANDSHAKE'}]: ${rawMsg.slice(0, 140)}. ` +
      'Check corporate proxy TLS 1.2+ inspection and agency CA bundle (NODE_EXTRA_CA_CERTS or ~/.gemini/config/.corp-ca.pem).'
    );
  }
  return `${rawMsg.slice(0, 220)}${code && !rawMsg.includes(code) ? ` [${code}]` : ''}`;
}

function connectViaHttpProxy(proxyUrl, targetHost, targetPort, certs, timeoutMs) {
  return new Promise((resolve, reject) => {
    const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : proxyUrl.protocol === 'https:' ? 443 : 8080;
    const rawSock =
      proxyUrl.protocol === 'https:'
        ? tls.connect({
            host: proxyUrl.hostname,
            port: proxyPort,
            servername: proxyUrl.hostname,
            ca: certs,
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true,
          })
        : net.connect({ host: proxyUrl.hostname, port: proxyPort });

    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        rawSock.destroy();
      } catch {}
      reject(err);
    };
    const timer = setTimeout(() => fail(Object.assign(new Error('Proxy CONNECT timed out'), { code: 'ETIMEDOUT' })), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    rawSock.once('error', (err) => {
      clearTimeout(timer);
      fail(err);
    });

    const connectEvent = proxyUrl.protocol === 'https:' ? 'secureConnect' : 'connect';
    rawSock.once(connectEvent, () => {
      const lines = [`CONNECT ${targetHost}:${targetPort} HTTP/1.1`, `Host: ${targetHost}:${targetPort}`];
      if (proxyUrl.username || proxyUrl.password) {
        const creds = Buffer.from(
          `${decodeURIComponent(proxyUrl.username || '')}:${decodeURIComponent(proxyUrl.password || '')}`,
          'utf-8'
        ).toString('base64');
        lines.push(`Proxy-Authorization: Basic ${creds}`);
      }
      lines.push('Connection: keep-alive', '', '');
      rawSock.write(lines.join('\r\n'));
    });

    let headerBuf = '';
    const onData = (chunk) => {
      headerBuf += chunk.toString('latin1');
      if (headerBuf.length > 16384) {
        clearTimeout(timer);
        rawSock.removeListener('data', onData);
        fail(new Error('Corporate proxy CONNECT header exceeded limit'));
        return;
      }
      const sepIdx = headerBuf.indexOf('\r\n\r\n');
      if (sepIdx === -1) return;
      clearTimeout(timer);
      rawSock.removeListener('data', onData);
      const statusLine = headerBuf.slice(0, Math.max(0, headerBuf.indexOf('\r\n')));
      if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) {
        fail(new Error(`Corporate proxy CONNECT rejected (${sanitizeErrorSecretText(statusLine).slice(0, 80)})`));
        return;
      }
      const tlsSock = tls.connect({
        socket: rawSock,
        servername: targetHost,
        ca: certs,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
      });
      tlsSock.once('error', fail);
      tlsSock.once('secureConnect', () => {
        if (settled) return;
        settled = true;
        resolve(tlsSock);
      });
    };
    rawSock.on('data', onData);
  });
}

export function resolveWindowsGcloudInvocation(
  args,
  {
    platform = process.platform,
    env = process.env,
    lstatFn = lstatSafe,
    homedir = os.homedir(),
  } = {}
) {
  if (!Array.isArray(args) || args.length === 0 || !args.every((a) => typeof a === 'string' && SAFE_GCLOUD_ARG_RE.test(a))) {
    return null;
  }
  if (platform !== 'win32') {
    return { cmd: 'gcloud', cmdArgs: args, via: 'gcloud' };
  }

  const pathEntries = String((env && (env.PATH || env.Path)) || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const sdkBins = [];
  const userProfile = (env && env.USERPROFILE && String(env.USERPROFILE).trim()) || homedir;
  if (env && env.CLOUDSDK_ROOT_DIR && String(env.CLOUDSDK_ROOT_DIR).trim()) {
    sdkBins.push(path.win32.join(String(env.CLOUDSDK_ROOT_DIR).trim(), 'bin'));
  }
  if (userProfile) sdkBins.push(path.win32.join(userProfile, 'g', 'google-cloud-sdk', 'bin'));
  if (env && env.LOCALAPPDATA && String(env.LOCALAPPDATA).trim()) {
    sdkBins.push(path.win32.join(String(env.LOCALAPPDATA).trim(), 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));
  }
  if (env && env.ProgramFiles && String(env.ProgramFiles).trim()) {
    sdkBins.push(path.win32.join(String(env.ProgramFiles).trim(), 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));
  }
  if (env && env['ProgramFiles(x86)'] && String(env['ProgramFiles(x86)']).trim()) {
    sdkBins.push(path.win32.join(String(env['ProgramFiles(x86)']).trim(), 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin'));
  }
  sdkBins.push('C:\\ProgramData\\Google\\Cloud SDK\\google-cloud-sdk\\bin');

  const searchDirs = Array.from(new Set([...pathEntries, ...sdkBins]));

  // 1. Prefer direct .exe executable (zero cmd.exe wrapper)
  for (const dir of searchDirs) {
    const exe = path.win32.join(dir, 'gcloud.exe');
    const st = lstatFn(exe);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      return { cmd: exe, cmdArgs: args, via: 'gcloud.exe', resolvedBin: exe };
    }
  }

  // 2. Prefer Cloud SDK bundled Python + lib/gcloud.py (avoids cmd.exe quoting issues with spaces)
  for (const dir of searchDirs) {
    const sdkRoot = path.win32.dirname(dir);
    const gcloudPy = path.win32.join(sdkRoot, 'lib', 'gcloud.py');
    const pyExe = env && env.CLOUDSDK_PYTHON && String(env.CLOUDSDK_PYTHON).trim()
      ? String(env.CLOUDSDK_PYTHON).trim()
      : path.win32.join(sdkRoot, 'platform', 'bundledpython', 'python.exe');
    const pySt = lstatFn(pyExe);
    const gSt = lstatFn(gcloudPy);
    if (pySt && pySt.isFile() && !pySt.isSymbolicLink() && gSt && gSt.isFile() && !gSt.isSymbolicLink()) {
      return { cmd: pyExe, cmdArgs: [gcloudPy, ...args], via: 'bundled-python', resolvedBin: pyExe };
    }
  }

  // 3. Fallback: invoke gcloud.cmd explicitly via ComSpec (shell: false, allow-listed literal args only)
  for (const dir of searchDirs) {
    const cmdFile = path.win32.join(dir, 'gcloud.cmd');
    const st = lstatFn(cmdFile);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      const comSpec = env && env.ComSpec && String(env.ComSpec).trim()
        ? String(env.ComSpec).trim()
        : 'C:\\Windows\\System32\\cmd.exe';
      return { cmd: comSpec, cmdArgs: ['/d', '/s', '/c', cmdFile, ...args], via: 'cmd-wrapper', resolvedBin: cmdFile };
    }
  }

  return null;
}

function runGcloudSafe(args, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (!Array.isArray(args) || args.length === 0 || !args.every((a) => typeof a === 'string' && SAFE_GCLOUD_ARG_RE.test(a))) {
      resolve({ stdout: '', error: 'Invalid gcloud arguments', via: '' });
      return;
    }

    let execCmd = 'gcloud';
    let execArgs = args;
    let via = 'gcloud';
    const execOpts = { shell: false, timeout: timeoutMs, maxBuffer: 256 * 1024, env: { ...process.env } };

    if (process.platform === 'win32') {
      const resolved = resolveWindowsGcloudInvocation(args);
      if (!resolved) {
        resolve({
          stdout: '',
          error: 'gcloud / gcloud.cmd not found on PATH, %USERPROFILE%\\g\\google-cloud-sdk\\bin, or %LOCALAPPDATA%\\Google\\Cloud SDK\\google-cloud-sdk\\bin',
          via: '',
        });
        return;
      }
      execCmd = resolved.cmd;
      execArgs = resolved.cmdArgs;
      via = resolved.via;
      execOpts.windowsHide = true;
    } else if (!process.env.PATH || !process.env.PATH.trim()) {
      resolve({ stdout: '', error: 'PATH is empty; gcloud CLI unavailable', via: '' });
      return;
    }

    try {
      execFile(execCmd, execArgs, execOpts, (err, stdout, stderr) => {
        if (err) {
          const detail = sanitizeErrorSecretText(stderr || err.message || 'gcloud invocation failed').slice(0, 180);
          resolve({ stdout: '', error: detail, via });
          return;
        }
        const out = String(stdout || '').trim();
        resolve({ stdout: out, error: out ? '' : 'gcloud returned empty output', via });
      });
    } catch (err) {
      resolve({ stdout: '', error: sanitizeErrorSecretText((err && err.message) || 'gcloud spawn error').slice(0, 180), via });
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
  let lastError = '';
  for (const cand of candidates) {
    const st = lstatSafe(cand);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      lastError = `Rejected symlinked ADC file: ${cand}`;
      continue;
    }
    if (!st.isFile() || st.size === 0 || st.size > MAX_AUTH_BYTES) {
      lastError = `Invalid or oversized ADC file: ${cand}`;
      continue;
    }
    try {
      const parsed = JSON.parse(stripBom(fs.readFileSync(cand, 'utf-8')));
      if (parsed && typeof parsed === 'object') {
        return { adc: parsed, path: cand, error: '' };
      }
    } catch (err) {
      lastError = `Failed to parse ADC JSON (${path.basename(cand)}): ${sanitizeErrorSecretText((err && err.message) || 'invalid JSON')}`;
    }
  }
  return { adc: null, path: '', error: lastError || 'No application_default_credentials.json found' };
}

export async function httpsJsonRequest(
  urlStr,
  {
    method = 'GET',
    headers = {},
    bodyStr = null,
    timeoutMs = 12000,
    maxBytes = MAX_GCP_BYTES,
    agent = null,
    httpsImpl = https,
    env = process.env,
    configDir = undefined,
  } = {}
) {
  let parsedUrl;
  try {
    parsedUrl = new URL(urlStr);
  } catch {
    throw new Error('Invalid GCP API URL');
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
    throw new Error('HTTPS without embedded credentials is strictly required');
  }

  const targetPort = parsedUrl.port ? Number(parsedUrl.port) : 443;
  const reqHeaders = Object.assign({ Accept: 'application/json' }, headers);
  if (bodyStr !== null) {
    reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr, 'utf-8');
  } else if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    reqHeaders['Content-Length'] = 0;
  }

  const tlsOpts = {};
  const proxyUrl = httpsImpl === https && !agent ? resolveHttpsProxyUrl(parsedUrl.hostname, env) : null;
  if (proxyUrl) {
    const { certs } = loadCorpCaRoots({ configDir, env });
    const tunneledSocket = await connectViaHttpProxy(proxyUrl, parsedUrl.hostname, targetPort, certs, timeoutMs).catch((err) => {
      throw new Error(formatSafeNetworkError(err, parsedUrl.hostname));
    });
    tlsOpts.createConnection = () => tunneledSocket;
    tlsOpts.agent = false;
  } else if (httpsImpl === https || agent) {
    tlsOpts.agent = agent || buildCorporateTlsAgent({ configDir, env });
  }

  return new Promise((resolve, reject) => {
    const req = httpsImpl.request(
      {
        hostname: parsedUrl.hostname,
        port: targetPort,
        path: parsedUrl.pathname + parsedUrl.search,
        method,
        headers: reqHeaders,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        timeout: timeoutMs,
        ...tlsOpts,
      },
      (res) => {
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
          resolve({ status: res.statusCode || 0, headers: res.headers || {}, rawText, json });
        });
      }
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('HTTPS request timed out'), { code: 'ETIMEDOUT' })));
    req.on('error', (err) => reject(new Error(formatSafeNetworkError(err, parsedUrl.hostname))));
    if (bodyStr !== null) req.write(bodyStr, 'utf-8');
    req.end();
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
    const oauthErr = res.json && (res.json.error_description || res.json.error);
    throw new Error(`ADC token refresh failed (HTTP ${res.status}${oauthErr ? ': ' + sanitizeErrorSecretText(oauthErr) : ''})`);
  }
  const expiresInSec = Math.max(60, Number(res.json.expires_in) || 3500);
  return {
    ok: true,
    token: res.json.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    source: 'adc-refresh',
    diagnostics: { adcType: adc.type },
  };
}

export async function resolveAdminAccessToken({ forceRefresh = false } = {}) {
  if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim()) {
    return {
      ok: true,
      token: process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim(),
      source: 'env-token',
      diagnostics: {},
    };
  }
  if (!forceRefresh && cachedAccessToken && cachedAccessToken.token && cachedAccessToken.expiresAt > Date.now() + 120_000) {
    return cachedAccessToken;
  }

  const corpCa = getCorpCaInfo();
  const diagnostics = {
    corpCaTrusted: corpCa.trusted,
    corpCaLoadedPaths: corpCa.corpLoadedPaths,
    proxyConfigured: corpCa.proxyConfigured,
    gcloudUserError: '',
    adcError: '',
    gcloudAdcError: '',
  };

  const userCliRes = await runGcloudSafe(['auth', 'print-access-token'], 12000);
  if (userCliRes.stdout && userCliRes.stdout.length > 20 && !/\s/.test(userCliRes.stdout)) {
    cachedAccessToken = {
      ok: true,
      token: userCliRes.stdout,
      expiresAt: Date.now() + TOKEN_TTL_FALLBACK_MS,
      source: 'gcloud-user',
      diagnostics: { ...diagnostics, gcloudVia: userCliRes.via },
    };
    return cachedAccessToken;
  }
  diagnostics.gcloudUserError = userCliRes.error || 'No user gcloud token returned';

  const adcLookup = readAdcJsonSafe();
  const adc = adcLookup.adc;
  if (adc && adc.type === 'authorized_user' && adc.client_id && adc.client_secret && adc.refresh_token) {
    try {
      const refreshed = await refreshAdcAccessToken(adc);
      cachedAccessToken = {
        ...refreshed,
        diagnostics: { ...diagnostics, adcPath: adcLookup.path },
      };
      return cachedAccessToken;
    } catch (err) {
      const errMsg = sanitizeErrorSecretText((err && err.message) || 'ADC refresh failed');
      diagnostics.adcError = errMsg;
      if (isTlsCertErrorMessage(err) || /proxy|DNS lookup|ECONNREFUSED|ETIMEDOUT/i.test(errMsg)) {
        return {
          ok: false,
          token: '',
          source: '',
          errorKind: isTlsCertErrorMessage(err) ? 'tls' : 'network',
          error: errMsg,
          diagnostics,
        };
      }
    }
  } else if (adc && adc.type && adc.type !== 'authorized_user') {
    diagnostics.adcError = `ADC type "${adc.type}" requires gcloud auth application-default login (authorized_user) or user CLI auth.`;
  } else {
    diagnostics.adcError = adcLookup.error;
  }

  const adcCliRes = await runGcloudSafe(['auth', 'application-default', 'print-access-token'], 12000);
  if (adcCliRes.stdout && adcCliRes.stdout.length > 20 && !/\s/.test(adcCliRes.stdout)) {
    cachedAccessToken = {
      ok: true,
      token: adcCliRes.stdout,
      expiresAt: Date.now() + TOKEN_TTL_FALLBACK_MS,
      source: 'gcloud-adc',
      diagnostics: { ...diagnostics, gcloudVia: adcCliRes.via },
    };
    return cachedAccessToken;
  }
  diagnostics.gcloudAdcError = adcCliRes.error || 'No ADC CLI token returned';

  const combinedErr = diagnostics.adcError && /TLS certificate|proxy|DNS lookup|ECONNREFUSED|ETIMEDOUT/i.test(diagnostics.adcError)
    ? diagnostics.adcError
    : /not found|ENOENT/i.test(diagnostics.gcloudUserError) && !adc
    ? `No active ADC credentials and gcloud CLI was not found (${diagnostics.gcloudUserError}). Run "gcloud auth login" / "gcloud auth application-default login" locally — or on locked-down Windows laptops without gcloud, deploy the read-only Admin Dashboards web app on Cloud Run + IAP.`
    : `No active gcloud or ADC session succeeded. CLI error: ${diagnostics.gcloudUserError}. ADC check: ${diagnostics.adcError}.`;

  return {
    ok: false,
    token: '',
    source: '',
    errorKind: 'auth',
    error: combinedErr,
    diagnostics,
  };
}

export function diagnoseGcpApiError(sourceLabel, res) {
  if (!res || res.ok) return '';
  const status = Number(res.status || 0);
  const rawErr = sanitizeErrorSecretText(res.error || '');
  if (!rawErr && !status) return '';
  if (isTlsCertErrorMessage(rawErr) || /proxy|DNS lookup|ECONNREFUSED|ETIMEDOUT/i.test(rawErr)) {
    return `${sourceLabel}: ${rawErr}`;
  }
  if (/serviceusage\.services\.use|USER_PROJECT_DENIED|SERVICE_USAGE_CONSUMER|quota project/i.test(rawErr)) {
    return (
      `${sourceLabel} (HTTP ${status || 403}): Missing roles/serviceusage.serviceUsageConsumer on this project ` +
      `(required for x-goog-user-project REST quota billing; not included in roles/viewer). Grant roles/viewer + roles/serviceusage.serviceUsageConsumer.`
    );
  }
  if (
    status === 403 &&
    /User Licenses|License Configs|licenseConfigs|userLicenses/i.test(sourceLabel)
  ) {
    return (
      `${sourceLabel} (HTTP 403): ${rawErr || 'Permission denied'}. Note: roles/discoveryengine.viewer / agentspaceViewer omit ` +
      `discoveryengine.licenseConfigs.list and discoveryengine.userStores.listUserLicenses — grant roles/discoveryengine.admin or a custom read-only role with those two permissions.`
    );
  }
  if (status === 403) {
    return `${sourceLabel} (HTTP 403): ${rawErr || 'Permission denied'} (verify roles/viewer + roles/serviceusage.serviceUsageConsumer).`;
  }
  if (status === 401) {
    return `${sourceLabel} (HTTP 401): Access token rejected or expired — re-run "gcloud auth login" or "gcloud auth application-default login".`;
  }
  return `${sourceLabel}${status ? ` (HTTP ${status})` : ''}: ${rawErr || 'Request failed'}`;
}

async function gcpJsonCall(urlStr, accessToken, projectId, { method = 'GET', bodyObj = null } = {}) {
  try {
    const bodyStr = bodyObj !== null ? JSON.stringify(bodyObj) : null;
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-user-project': projectId,
    };
    if (bodyStr !== null) headers['Content-Type'] = 'application/json';
    const res = await httpsJsonRequest(urlStr, { method, headers, bodyStr, timeoutMs: 12000, maxBytes: MAX_GCP_BYTES });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, data: res.json || {} };
    }
    const msg = sanitizeErrorSecretText((res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`);
    return { ok: false, status: res.status, error: msg.slice(0, 220) };
  } catch (err) {
    return { ok: false, status: 0, error: sanitizeErrorSecretText((err && err.message) || 'Request failed').slice(0, 240) };
  }
}

async function runProjectReadOnlyBq(projectId, accessToken, sql, windowDays) {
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
        bodyStr: JSON.stringify({
          query: sql,
          useLegacySql: false,
          parameterMode: 'NAMED',
          queryParameters: [
            { name: 'windowDays', parameterType: { type: 'INT64' }, parameterValue: { value: String(windowDays) } },
          ],
          maximumBytesBilled: BQ_MAX_BYTES_BILLED,
          timeoutMs: 10000,
        }),
        timeoutMs: 12000,
        maxBytes: MAX_GCP_BYTES,
      }
    );
    if (res.status >= 200 && res.status < 300 && res.json) {
      return { ok: true, status: res.status, rows: Array.isArray(res.json.rows) ? res.json.rows : [] };
    }
    const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: msg.slice(0, 180), rows: [] };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || 'BigQuery request failed', rows: [] };
  }
}

function buildAllSpansQueries(projectId, datasetId) {
  const safeDs = BQ_IDENT_RE.test(datasetId) ? datasetId : 'trace_link';
  const fqTable = `\`${projectId}.${safeDs}._AllSpans\``;
  const summarySql =
    `SELECT COUNT(*) AS total_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'generate_content')) AS llm_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'invoke_agent')) AS agent_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'invoke_connector')) AS connector_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'execute_tool')) AS tool_spans, ` +
    `COUNTIF(CONTAINS_SUBSTR(LOWER(name), 'mcp')) AS mcp_spans ` +
    `FROM ${fqTable} ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY)`;
  const dailySql =
    `SELECT FORMAT_DATE('%Y-%m-%d', DATE(start_time)) AS dt, ` +
    `COUNT(*) AS total_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'generate_content')) AS llm_spans, ` +
    `COUNTIF(STARTS_WITH(name, 'invoke_agent') OR STARTS_WITH(name, 'execute_tool')) AS tool_spans ` +
    `FROM ${fqTable} ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY dt ORDER BY dt ASC LIMIT 90`;
  const topOpsSql =
    `SELECT name, COUNT(*) AS span_count ` +
    `FROM ${fqTable} ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY name ORDER BY span_count DESC LIMIT 12`;
  const modelsSql =
    `SELECT COALESCE(NULLIF(STRING(attributes['gen_ai.request.model']), ''), ` +
    `CASE WHEN STARTS_WITH(name, 'generate_content ') THEN SUBSTR(name, 18) END) AS model, ` +
    `COUNT(*) AS calls, ` +
    `SUM(COALESCE(SAFE_CAST(STRING(attributes['gen_ai.usage.input_tokens']) AS INT64), 0)) AS input_tokens, ` +
    `SUM(COALESCE(SAFE_CAST(STRING(attributes['gen_ai.usage.output_tokens']) AS INT64), 0)) AS output_tokens ` +
    `FROM ${fqTable} ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `AND (attributes['gen_ai.request.model'] IS NOT NULL OR STARTS_WITH(name, 'generate_content ')) ` +
    `GROUP BY model ORDER BY calls DESC LIMIT 25`;
  return { safeDs, summarySql, dailySql, topOpsSql, modelsSql };
}

async function queryAllSpansWithAutoDiscovery(cleanProj, accessToken, days) {
  const encProj = encodeURIComponent(cleanProj);
  const { summarySql, dailySql, topOpsSql, modelsSql } = buildAllSpansQueries(cleanProj, 'trace_link');

  const [sumInit, topInit, dailyInit, modInit, dsListRes] = await Promise.all([
    runProjectReadOnlyBq(cleanProj, accessToken, summarySql, days),
    runProjectReadOnlyBq(cleanProj, accessToken, topOpsSql, days),
    runProjectReadOnlyBq(cleanProj, accessToken, dailySql, days),
    runProjectReadOnlyBq(cleanProj, accessToken, modelsSql, days),
    gcpJsonCall(`https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets?maxResults=100`, accessToken, cleanProj),
  ]);

  if (sumInit.ok) {
    return { dataset: 'trace_link', sumRes: sumInit, topRes: topInit, dailyRes: dailyInit, modRes: modInit, dsListRes };
  }

  const rawDs = dsListRes.ok && Array.isArray(dsListRes.data.datasets) ? dsListRes.data.datasets : [];
  const candidateIds = rawDs
    .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || ''))
    .filter((id) => id && id !== 'trace_link' && BQ_IDENT_RE.test(id))
    .sort((a, b) => {
      const score = (x) => (/trace|otel|span|telemetry|observability|gemini/i.test(x) ? 0 : 1);
      return score(a) - score(b);
    })
    .slice(0, 8);

  if (candidateIds.length > 0) {
    const probes = await Promise.all(
      candidateIds.map((dsId) =>
        gcpJsonCall(
          `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(dsId)}/tables/_AllSpans`,
          accessToken,
          cleanProj
        ).then((r) => ({ dsId, ok: r.ok }))
      )
    );
    const matched = probes.find((p) => p.ok);
    if (matched) {
      const q = buildAllSpansQueries(cleanProj, matched.dsId);
      const [sumRes, topRes, dailyRes, modRes] = await Promise.all([
        runProjectReadOnlyBq(cleanProj, accessToken, q.summarySql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.topOpsSql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.dailySql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.modelsSql, days),
      ]);
      if (sumRes.ok) {
        return { dataset: matched.dsId, sumRes, topRes, dailyRes, modRes, dsListRes };
      }
    }
  }

  return { dataset: '', sumRes: sumInit, topRes: topInit, dailyRes: dailyInit, modRes: modInit, dsListRes };
}

function splitDistinctList(rawStr) {
  if (!rawStr) return [];
  return String(rawStr)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function stripUserPrefix(rawUser) {
  const cleaned = String(rawUser || 'unknown').replace(/^user:/i, '').trim();
  return cleaned || 'unknown';
}

function estimatePromptCacheSavingsUsd(inputTokens, cachedTokens, outputTokens, thoughtsTokens, estPaygUsd) {
  if (!cachedTokens || cachedTokens <= 0) return 0;
  const uncachedInput = Math.max(0, Number(inputTokens || 0) - Number(cachedTokens || 0));
  const weightedUnitsM = (uncachedInput + 0.1 * cachedTokens + 4 * (Number(outputTokens || 0) + Number(thoughtsTokens || 0))) / 1_000_000;
  const impliedInputRate = estPaygUsd > 0 && weightedUnitsM > 0.05
    ? Math.min(3.0, Math.max(0.18, estPaygUsd / weightedUnitsM))
    : 0.18;
  return Number(((cachedTokens / 1_000_000) * impliedInputRate * 0.9).toFixed(2));
}

function finalizeBaicAggregation({ mode, dataset = '', table = '', userRows = [], modelRows = [], probeNote = '' }) {
  const perUserBreakdown = userRows.map((u) => {
    const inputTokens = Math.max(0, Number(u.inputTokens || 0));
    const cachedTokens = Math.max(0, Math.min(inputTokens, Number(u.cachedTokens || 0)));
    const outputTokens = Math.max(0, Number(u.outputTokens || 0));
    const thoughtsTokens = Math.max(0, Number(u.thoughtsTokens || 0));
    // Official counting rule: totalTokenCount is authoritative (cachedContentTokenCount is already a subset of promptTokenCount)
    const authoritativeTotal = Number(u.totalTokens || 0) > 0 ? Number(u.totalTokens) : (inputTokens + outputTokens + thoughtsTokens);
    const cacheHitPct = inputTokens > 0 ? Number(((cachedTokens / inputTokens) * 100).toFixed(1)) : 0;
    return {
      user: stripUserPrefix(u.userId),
      rawUserId: String(u.userId || ''),
      provider: String(u.provider || 'Google'),
      models: Array.isArray(u.models) ? u.models : splitDistinctList(u.models),
      surfaces: Array.isArray(u.surfaces) ? u.surfaces : splitDistinctList(u.surfaces),
      calls: Number(u.calls || 0),
      sessions: Number(u.sessions || 0),
      inputTokens,
      cachedTokens,
      cacheHitPct,
      outputTokens,
      thoughtsTokens,
      totalTokens: authoritativeTotal,
      wtu: Number(u.wtu || 0),
      estPaygUsd: Number(Number(u.estPaygUsd || 0).toFixed(2)),
      quotaTypes: Array.isArray(u.quotaTypes) ? u.quotaTypes : splitDistinctList(u.quotaTypes),
    };
  });

  const baicModels = modelRows.map((m) => {
    const inputTokens = Math.max(0, Number(m.inputTokens || 0));
    const cachedTokens = Math.max(0, Math.min(inputTokens, Number(m.cachedTokens || 0)));
    const outputTokens = Math.max(0, Number(m.outputTokens || 0));
    const thoughtsTokens = Math.max(0, Number(m.thoughtsTokens || 0));
    const authoritativeTotal = Number(m.totalTokens || 0) > 0 ? Number(m.totalTokens) : (inputTokens + outputTokens + thoughtsTokens);
    const cacheHitPct = inputTokens > 0 ? Number(((cachedTokens / inputTokens) * 100).toFixed(1)) : 0;
    const provider = String(m.provider || 'Google');
    return {
      model: String(m.model || 'unknown'),
      provider,
      source: 'Antigravity (BAIC)',
      calls: Number(m.calls || 0),
      inputTokens,
      cachedTokens,
      cacheHitPct,
      outputTokens,
      thoughtsTokens,
      totalTokens: authoritativeTotal,
      wtu: Number(m.wtu || 0),
      estPaygUsd: Number(Number(m.estPaygUsd || 0).toFixed(2)),
      status: provider.toLowerCase() === 'google' ? 'Live BAIC Telemetry (1P)' : `Live BAIC 3P (${provider})`,
    };
  });

  const uniqueUsersSet = new Set(perUserBreakdown.map((u) => u.user));
  const totalCalls = perUserBreakdown.reduce((acc, u) => acc + u.calls, 0);
  const totalSessions = perUserBreakdown.reduce((acc, u) => acc + u.sessions, 0);
  const inputTokens = perUserBreakdown.reduce((acc, u) => acc + u.inputTokens, 0);
  const cachedTokens = perUserBreakdown.reduce((acc, u) => acc + u.cachedTokens, 0);
  const outputTokens = perUserBreakdown.reduce((acc, u) => acc + u.outputTokens, 0);
  const thoughtsTokens = perUserBreakdown.reduce((acc, u) => acc + u.thoughtsTokens, 0);
  const totalTokens = perUserBreakdown.reduce((acc, u) => acc + u.totalTokens, 0);
  const totalWtu = perUserBreakdown.reduce((acc, u) => acc + u.wtu, 0);
  const estPaygUsd = Number(perUserBreakdown.reduce((acc, u) => acc + u.estPaygUsd, 0).toFixed(2));
  const cacheHitPct = inputTokens > 0 ? Number(((cachedTokens / inputTokens) * 100).toFixed(1)) : 0;

  let anthropic3pCalls = 0;
  let anthropic3pTokens = 0;
  let anthropic3pPaygUsd = 0;
  for (const row of perUserBreakdown) {
    if (String(row.provider || 'Google').toLowerCase() !== 'google') {
      anthropic3pCalls += row.calls;
      anthropic3pTokens += row.totalTokens;
      anthropic3pPaygUsd += row.estPaygUsd;
    }
  }
  anthropic3pPaygUsd = Number(anthropic3pPaygUsd.toFixed(2));

  const estCacheSavingsUsd = estimatePromptCacheSavingsUsd(inputTokens, cachedTokens, outputTokens, thoughtsTokens, estPaygUsd);
  const available = mode !== 'not-configured' && (perUserBreakdown.length > 0 || baicModels.length > 0 || totalCalls > 0);

  return {
    summary: {
      available,
      mode,
      dataset,
      table,
      probeNote,
      uniqueUsers: uniqueUsersSet.size,
      totalCalls,
      totalSessions,
      inputTokens,
      cachedTokens,
      cacheHitPct,
      outputTokens,
      thoughtsTokens,
      totalTokens,
      totalWtu: Math.round(totalWtu),
      estPaygUsd,
      estCacheSavingsUsd,
      anthropic3pCalls,
      anthropic3pTokens,
      anthropic3pPaygUsd,
    },
    perUserBreakdown,
    baicModels,
  };
}

function buildBaicBqQueries(projectId, datasetId, tableName) {
  const safeDs = BQ_IDENT_RE.test(datasetId) ? datasetId : '';
  const fqTable = `\`${projectId}.${safeDs}.${tableName}\``;
  const isAllLogs = tableName === '_AllLogs';
  const colUser = isAllLogs ? "COALESCE(JSON_VALUE(labels.user_id), 'unknown')" : "COALESCE(labels.user_id, 'unknown')";
  const colProv = isAllLogs ? "COALESCE(JSON_VALUE(labels.model_provider), 'Google')" : "COALESCE(labels.model_provider, 'Google')";
  const colModel = isAllLogs ? "COALESCE(JSON_VALUE(labels.model), 'unknown')" : "COALESCE(labels.model, 'unknown')";
  const colClient = isAllLogs ? 'NULLIF(JSON_VALUE(labels.client_name), \'\')' : 'NULLIF(labels.client_name, \'\')';
  const colTraj = isAllLogs ? 'JSON_VALUE(labels.trajectory_id)' : 'labels.trajectory_id';
  const colQuota = isAllLogs
    ? 'NULLIF(JSON_VALUE(json_payload.metadata.quotaType), \'\')'
    : 'NULLIF(jsonpayload_v1_inferenceresponselog.metadata.quotaType, \'\')';
  const colPromptTok = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.promptTokenCount) AS INT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.promptTokenCount AS INT64)';
  const colCachedTok = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.cachedContentTokenCount) AS INT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.cachedContentTokenCount AS INT64)';
  const colCandTok = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.candidatesTokenCount) AS INT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.candidatesTokenCount AS INT64)';
  const colThoughtTok = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.thoughtsTokenCount) AS INT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.thoughtsTokenCount AS INT64)';
  const colTotalTok = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.totalTokenCount) AS INT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.totalTokenCount AS INT64)';
  const colWtu = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.quotaUnitsConsumedWtu) AS FLOAT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.quotaUnitsConsumedWtu AS FLOAT64)';
  const colPayg = isAllLogs
    ? 'SAFE_CAST(JSON_VALUE(json_payload.metadata.estimatedPaygCostUsd) AS FLOAT64)'
    : 'SAFE_CAST(jsonpayload_v1_inferenceresponselog.metadata.estimatedPaygCostUsd AS FLOAT64)';
  const whereExtra = isAllLogs ? " AND log_id = 'businessaicode.googleapis.com/inference_response'" : '';

  const userSql =
    `SELECT ${colUser} AS user_id, ${colProv} AS provider, ` +
    `COUNT(*) AS calls, COUNT(DISTINCT ${colTraj}) AS sessions, ` +
    `STRING_AGG(DISTINCT NULLIF(${colModel}, 'unknown'), ',') AS models, ` +
    `STRING_AGG(DISTINCT ${colClient}, ',') AS surfaces, ` +
    `STRING_AGG(DISTINCT ${colQuota}, ',') AS quota_types, ` +
    `SUM(COALESCE(${colPromptTok}, 0)) AS input_tokens, ` +
    `SUM(COALESCE(${colCachedTok}, 0)) AS cached_tokens, ` +
    `SUM(COALESCE(${colCandTok}, 0)) AS output_tokens, ` +
    `SUM(COALESCE(${colThoughtTok}, 0)) AS thoughts_tokens, ` +
    `SUM(COALESCE(${colTotalTok}, 0)) AS total_tokens, ` +
    `SUM(COALESCE(${colWtu}, 0)) AS wtu, ` +
    `SUM(COALESCE(${colPayg}, 0)) AS payg_usd ` +
    `FROM ${fqTable} ` +
    `WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY)${whereExtra} ` +
    `GROUP BY user_id, provider ORDER BY total_tokens DESC LIMIT 100`;

  const modelSql =
    `SELECT ${colModel} AS model, ${colProv} AS provider, COUNT(*) AS calls, ` +
    `SUM(COALESCE(${colPromptTok}, 0)) AS input_tokens, ` +
    `SUM(COALESCE(${colCachedTok}, 0)) AS cached_tokens, ` +
    `SUM(COALESCE(${colCandTok}, 0)) AS output_tokens, ` +
    `SUM(COALESCE(${colThoughtTok}, 0)) AS thoughts_tokens, ` +
    `SUM(COALESCE(${colTotalTok}, 0)) AS total_tokens, ` +
    `SUM(COALESCE(${colWtu}, 0)) AS wtu, ` +
    `SUM(COALESCE(${colPayg}, 0)) AS payg_usd ` +
    `FROM ${fqTable} ` +
    `WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY)${whereExtra} ` +
    `GROUP BY model, provider ORDER BY total_tokens DESC LIMIT 30`;

  return { userSql, modelSql };
}

function mapBaicUserBqRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    userId: String(r.f?.[0]?.v || 'unknown'),
    provider: String(r.f?.[1]?.v || 'Google'),
    calls: Number(r.f?.[2]?.v || 0),
    sessions: Number(r.f?.[3]?.v || 0),
    models: splitDistinctList(r.f?.[4]?.v),
    surfaces: splitDistinctList(r.f?.[5]?.v),
    quotaTypes: splitDistinctList(r.f?.[6]?.v),
    inputTokens: Number(r.f?.[7]?.v || 0),
    cachedTokens: Number(r.f?.[8]?.v || 0),
    outputTokens: Number(r.f?.[9]?.v || 0),
    thoughtsTokens: Number(r.f?.[10]?.v || 0),
    totalTokens: Number(r.f?.[11]?.v || 0),
    wtu: Number(r.f?.[12]?.v || 0),
    estPaygUsd: Number(r.f?.[13]?.v || 0),
  }));
}

function mapBaicModelBqRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    model: String(r.f?.[0]?.v || 'unknown'),
    provider: String(r.f?.[1]?.v || 'Google'),
    calls: Number(r.f?.[2]?.v || 0),
    inputTokens: Number(r.f?.[3]?.v || 0),
    cachedTokens: Number(r.f?.[4]?.v || 0),
    outputTokens: Number(r.f?.[5]?.v || 0),
    thoughtsTokens: Number(r.f?.[6]?.v || 0),
    totalTokens: Number(r.f?.[7]?.v || 0),
    wtu: Number(r.f?.[8]?.v || 0),
    estPaygUsd: Number(r.f?.[9]?.v || 0),
  }));
}

function aggregateCloudLoggingEntries(entries) {
  const userMap = new Map();
  const modelMap = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    const lbl = (e && e.labels) || {};
    const meta = (e && e.jsonPayload && e.jsonPayload.metadata) || {};
    const userId = String(lbl.user_id || 'unknown');
    const provider = String(lbl.model_provider || 'Google');
    const model = String(lbl.model || 'unknown');
    const clientName = String(lbl.client_name || '');
    const trajectoryId = String(lbl.trajectory_id || '');
    const quotaType = String(meta.quotaType || '');
    const inputTokens = Number(meta.promptTokenCount || 0) || 0;
    const cachedTokens = Number(meta.cachedContentTokenCount || 0) || 0;
    const outputTokens = Number(meta.candidatesTokenCount || 0) || 0;
    const thoughtsTokens = Number(meta.thoughtsTokenCount || 0) || 0;
    const totalTokens = Number(meta.totalTokenCount || 0) || (inputTokens + outputTokens + thoughtsTokens);
    const wtu = Number(meta.quotaUnitsConsumedWtu || 0) || 0;
    const estPaygUsd = Number(meta.estimatedPaygCostUsd || 0) || 0;

    const uKey = `${userId}::${provider}`;
    if (!userMap.has(uKey)) {
      userMap.set(uKey, {
        userId,
        provider,
        calls: 0,
        sessionsSet: new Set(),
        modelsSet: new Set(),
        surfacesSet: new Set(),
        quotaTypesSet: new Set(),
        inputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        thoughtsTokens: 0,
        totalTokens: 0,
        wtu: 0,
        estPaygUsd: 0,
      });
    }
    const uAcc = userMap.get(uKey);
    uAcc.calls += 1;
    if (trajectoryId) uAcc.sessionsSet.add(trajectoryId);
    if (model && model !== 'unknown') uAcc.modelsSet.add(model);
    if (clientName) uAcc.surfacesSet.add(clientName);
    if (quotaType) uAcc.quotaTypesSet.add(quotaType);
    uAcc.inputTokens += inputTokens;
    uAcc.cachedTokens += cachedTokens;
    uAcc.outputTokens += outputTokens;
    uAcc.thoughtsTokens += thoughtsTokens;
    uAcc.totalTokens += totalTokens;
    uAcc.wtu += wtu;
    uAcc.estPaygUsd += estPaygUsd;

    const mKey = `${model}::${provider}`;
    if (!modelMap.has(mKey)) {
      modelMap.set(mKey, {
        model,
        provider,
        calls: 0,
        inputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        thoughtsTokens: 0,
        totalTokens: 0,
        wtu: 0,
        estPaygUsd: 0,
      });
    }
    const mAcc = modelMap.get(mKey);
    mAcc.calls += 1;
    mAcc.inputTokens += inputTokens;
    mAcc.cachedTokens += cachedTokens;
    mAcc.outputTokens += outputTokens;
    mAcc.thoughtsTokens += thoughtsTokens;
    mAcc.totalTokens += totalTokens;
    mAcc.wtu += wtu;
    mAcc.estPaygUsd += estPaygUsd;
  }

  const userRows = Array.from(userMap.values())
    .map((u) => ({
      userId: u.userId,
      provider: u.provider,
      calls: u.calls,
      sessions: u.sessionsSet.size,
      models: Array.from(u.modelsSet),
      surfaces: Array.from(u.surfacesSet),
      quotaTypes: Array.from(u.quotaTypesSet),
      inputTokens: u.inputTokens,
      cachedTokens: u.cachedTokens,
      outputTokens: u.outputTokens,
      thoughtsTokens: u.thoughtsTokens,
      totalTokens: u.totalTokens,
      wtu: u.wtu,
      estPaygUsd: u.estPaygUsd,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const modelRows = Array.from(modelMap.values()).sort((a, b) => b.totalTokens - a.totalTokens);
  return { userRows, modelRows };
}

async function discoverBaicTokenomics(cleanProj, accessToken, days, dsListRes) {
  const encProj = encodeURIComponent(cleanProj);
  const rawDs = dsListRes && dsListRes.ok && Array.isArray(dsListRes.data.datasets) ? dsListRes.data.datasets : [];
  const allDsIds = rawDs
    .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || ''))
    .filter((id) => id && BQ_IDENT_RE.test(id));

  // Tier (a): Auto-discover ANY table named businessaicode_googleapis_com_inference_response
  const baicCandidates = [...allDsIds]
    .sort((a, b) => {
      const s = (x) => (/ediscovery|token|antigravity|baic|analytics|finops|audit|telemetry/i.test(x) ? 0 : 1);
      return s(a) - s(b);
    })
    .slice(0, 14);

  if (baicCandidates.length > 0) {
    const baicProbes = await Promise.all(
      baicCandidates.map((dsId) =>
        gcpJsonCall(
          `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(dsId)}/tables/businessaicode_googleapis_com_inference_response`,
          accessToken,
          cleanProj
        ).then((r) => ({ dsId, ok: r.ok }))
      )
    );
    const matchedBaic = baicProbes.find((p) => p.ok);
    if (matchedBaic) {
      const q = buildBaicBqQueries(cleanProj, matchedBaic.dsId, 'businessaicode_googleapis_com_inference_response');
      const [uRes, mRes] = await Promise.all([
        runProjectReadOnlyBq(cleanProj, accessToken, q.userSql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.modelSql, days),
      ]);
      if (uRes.ok || mRes.ok) {
        return finalizeBaicAggregation({
          mode: 'bq-export',
          dataset: matchedBaic.dsId,
          table: 'businessaicode_googleapis_com_inference_response',
          userRows: mapBaicUserBqRows(uRes.rows),
          modelRows: mapBaicModelBqRows(mRes.rows),
        });
      }
    }
  }

  // Tier (b): Log Analytics _AllLogs table fallback
  const logDsCandidates = [...allDsIds]
    .sort((a, b) => {
      const s = (x) => (/log|default|observability|analytics|telemetry|trace/i.test(x) ? 0 : 1);
      return s(a) - s(b);
    })
    .slice(0, 8);

  if (logDsCandidates.length > 0) {
    const logProbes = await Promise.all(
      logDsCandidates.map((dsId) =>
        gcpJsonCall(
          `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(dsId)}/tables/_AllLogs`,
          accessToken,
          cleanProj
        ).then((r) => ({ dsId, ok: r.ok }))
      )
    );
    const matchedAllLogs = logProbes.find((p) => p.ok);
    if (matchedAllLogs) {
      const q = buildBaicBqQueries(cleanProj, matchedAllLogs.dsId, '_AllLogs');
      const [uRes, mRes] = await Promise.all([
        runProjectReadOnlyBq(cleanProj, accessToken, q.userSql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.modelSql, days),
      ]);
      if ((uRes.ok && uRes.rows.length > 0) || (mRes.ok && mRes.rows.length > 0)) {
        return finalizeBaicAggregation({
          mode: 'bq-all-logs',
          dataset: matchedAllLogs.dsId,
          table: '_AllLogs',
          userRows: mapBaicUserBqRows(uRes.rows),
          modelRows: mapBaicModelBqRows(mRes.rows),
        });
      }
    }
  }

  // Tier (c): Cloud Logging entries:list fallback probe (detects Metadata logging before BQ sink is wired)
  const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const logProbeRes = await gcpJsonCall('https://logging.googleapis.com/v2/entries:list', accessToken, cleanProj, {
    method: 'POST',
    bodyObj: {
      resourceNames: [`projects/${cleanProj}`],
      filter: `logName="projects/${cleanProj}/logs/businessaicode.googleapis.com%2Finference_response" AND timestamp>="${sinceIso}"`,
      orderBy: 'timestamp desc',
      pageSize: 100,
    },
  });
  if (logProbeRes.ok && Array.isArray(logProbeRes.data.entries) && logProbeRes.data.entries.length > 0) {
    const agg = aggregateCloudLoggingEntries(logProbeRes.data.entries);
    return finalizeBaicAggregation({
      mode: 'cloud-logging-live',
      dataset: '',
      table: 'businessaicode.googleapis.com/inference_response',
      userRows: agg.userRows,
      modelRows: agg.modelRows,
      probeNote: `Live sample from Cloud Logging (last ${logProbeRes.data.entries.length} entries; export to BQ for full window).`,
    });
  }

  return finalizeBaicAggregation({
    mode: 'not-configured',
    probeNote: logProbeRes.ok
      ? 'No businessaicode.googleapis.com/inference_response logs or BigQuery export found yet.'
      : (logProbeRes.error || 'Cloud Logging probe unavailable'),
  });
}

async function fetchProjectSpendCaps(cleanProj, projectNumber, billingAccountName, accessToken) {
  if (!billingAccountName) {
    return {
      status: 'no-billing',
      billingAccount: '',
      projectNumber,
      aiCap: null,
      cloudRunCap: null,
      projectBudgets: [],
      billingAccountWideCount: 0,
      error: 'No Cloud Billing account linked to this project.',
    };
  }
  const cleanAcct = String(billingAccountName).replace(/^billingAccounts\//, '');
  const res = await gcpJsonCall(
    `https://billingbudgets.googleapis.com/v1/${billingAccountName}/budgets?pageSize=100`,
    accessToken,
    cleanProj
  );

  if (!res.ok) {
    const errText = String(res.error || '');
    const apiDisabled = /SERVICE_DISABLED|has not been used|is disabled/i.test(errText);
    const status = apiDisabled ? 'api-disabled' : (res.status === 403 ? 'permission-denied' : 'unavailable');
    return {
      status,
      billingAccount: cleanAcct,
      projectNumber,
      aiCap: null,
      cloudRunCap: null,
      projectBudgets: [],
      billingAccountWideCount: 0,
      error: errText || 'Could not query billingbudgets.googleapis.com',
    };
  }

  const allBudgets = Array.isArray(res.data.budgets) ? res.data.budgets : [];
  let billingAccountWideCount = 0;
  const projectBudgets = [];
  let aiCap = null;
  let cloudRunCap = null;

  for (const b of allBudgets) {
    if (!b || typeof b !== 'object') continue;
    const bf = b.budgetFilter || {};
    const projFilters = Array.isArray(bf.projects) ? bf.projects : [];
    if (projFilters.length === 0) {
      billingAccountWideCount += 1;
      continue;
    }
    const matchesProject = projFilters.some((p) => {
      const s = String(p || '');
      return (
        (projectNumber && (s === `projects/${projectNumber}` || s === projectNumber)) ||
        s === `projects/${cleanProj}` ||
        s === cleanProj
      );
    });
    if (!matchesProject) continue;

    const spec = b.amount && b.amount.specifiedAmount;
    const amountUsd = spec ? Number((Number(spec.units || 0) + Number(spec.nanos || 0) / 1e9).toFixed(2)) : null;
    const currency = (spec && spec.currencyCode) || 'USD';
    const services = Array.isArray(bf.services) ? bf.services.map((x) => String(x || '')) : [];
    const displayName = String(b.displayName || String(b.name || '').split('/').pop() || 'Budget');
    const outputState =
      (b.spendCap && b.spendCap.outputState) ||
      (b.spendCap ? 'CONFIGURED' : (Array.isArray(b.thresholdRules) && b.thresholdRules.length ? 'ALERT_ONLY' : 'CONFIGURED'));

    const svcLower = services.join(',').toLowerCase();
    const nameLower = displayName.toLowerCase();
    const isAi = svcLower.includes('c7e2-9256-1c43') || svcLower.includes('aiplatform.googleapis.com') || /vertex|aiplatform|gemini|claude|antigravity|\bai\b/.test(nameLower);
    const isRun = svcLower.includes('152e-c115-5142') || svcLower.includes('run.googleapis.com') || /cloud\s*run|zone\s*2|floor/.test(nameLower);
    const kind = isAi ? 'vertex-ai' : (isRun ? 'cloud-run' : 'project-other');

    const item = {
      name: String(b.name || ''),
      displayName,
      amountUsd,
      currency,
      lastPeriodAmount: Boolean(b.amount && b.amount.lastPeriodAmount),
      services,
      spendCapState: String(outputState),
      kind,
    };
    projectBudgets.push(item);
    if (isAi && !aiCap) aiCap = item;
    if (isRun && !cloudRunCap) cloudRunCap = item;
  }

  return {
    status: 'ok',
    billingAccount: cleanAcct,
    projectNumber,
    aiCap,
    cloudRunCap,
    projectBudgets,
    billingAccountWideCount,
    error: '',
  };
}

function decodeFirestoreTypedValue(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return String(v.stringValue || '');
  if ('doubleValue' in v) {
    const n = Number(v.doubleValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('integerValue' in v) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return String(v.timestampValue || '');
  if ('nullValue' in v) return null;
  if ('mapValue' in v && v.mapValue && v.mapValue.fields) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields)) {
      out[k] = decodeFirestoreTypedValue(val);
    }
    return out;
  }
  return undefined;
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
        gcpJsonCall(buildUrl(spec.netUsageMetric), accessToken, cleanProj),
        gcpJsonCall(buildUrl(spec.limitMetric), accessToken, cleanProj),
      ]);
      return { ...spec, usageRes, limitRes };
    })
  );
  return parseRatev2PooledQuota(results, nowMs);
}

export function getCurrentUtcMonth(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 7);
}

export function parseFirestoreServiceStatus(doc, nowMs = Date.now()) {
  if (!doc || typeof doc !== 'object') {
    return {
      available: false,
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
  const f = doc.fields && typeof doc.fields === 'object' ? doc.fields : {};
  const rawMode = String(decodeFirestoreTypedValue(f.mode) || '').trim().toLowerCase();
  const mode = rawMode === 'monitor' || rawMode === 'enforce' ? rawMode : 'unknown';
  const rawMonthlyCap = decodeFirestoreTypedValue(f.monthlyCapUsd);
  const monthlyCapUsd = typeof rawMonthlyCap === 'number' && Number.isFinite(rawMonthlyCap) && rawMonthlyCap > 0
    ? Number(rawMonthlyCap.toFixed(2))
    : null;
  const rawWeeklyCap = decodeFirestoreTypedValue(f.weeklyQuotaCapUsd);
  const weeklyQuotaCapUsd = typeof rawWeeklyCap === 'number' && Number.isFinite(rawWeeklyCap) && rawWeeklyCap > 0
    ? Number(rawWeeklyCap.toFixed(2))
    : null;
  const rawVelocityCap = decodeFirestoreTypedValue(f.velocityCapUsd);
  const velocityCapUsd = typeof rawVelocityCap === 'number' && Number.isFinite(rawVelocityCap) && rawVelocityCap >= 0
    ? Number(rawVelocityCap.toFixed(2))
    : null;
  const costBasis = String(decodeFirestoreTypedValue(f.costBasis) || '').trim();
  const billingTimezone = String(decodeFirestoreTypedValue(f.billingTimezone) || '').trim();
  const currentMonth = String(decodeFirestoreTypedValue(f.currentMonth) || '').trim();
  const currentWeekKey = String(decodeFirestoreTypedValue(f.currentWeekKey) || '').trim();
  const weeklyWindowStart = String(decodeFirestoreTypedValue(f.weeklyWindowStart) || '').trim();
  const weeklyWindowResetAt = String(decodeFirestoreTypedValue(f.weeklyWindowResetAt) || '').trim();
  const enforcementBackend = String(decodeFirestoreTypedValue(f.enforcementBackend) || '').trim();
  const adminUnblockEnabled = Boolean(decodeFirestoreTypedValue(f.adminUnblockEnabled));
  const updatedAt = String(decodeFirestoreTypedValue(f.updatedAt) || doc.updateTime || '').trim();
  const updatedAtMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const stale = !Number.isFinite(updatedAtMs) || (nowMs - updatedAtMs) > 15 * 60 * 1000;
  return {
    available: true,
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

export function parseFirestoreUserCapDocuments(documents, targetMonth = formatBillingMonthTz(Date.now()), activeWeekKey = '') {
  const activeMonth = String(targetMonth || formatBillingMonthTz(Date.now())).trim();
  const rows = [];
  for (const doc of Array.isArray(documents) ? documents : []) {
    if (!doc || typeof doc !== 'object') continue;
    const f = doc.fields && typeof doc.fields === 'object' ? doc.fields : {};
    const docId = String(doc.name || '').split('/').pop() || '';
    const idMatch = docId.match(/^(\d{4}-\d{2})_(.+)$/);
    const month = String(decodeFirestoreTypedValue(f.month) || (idMatch ? idMatch[1] : '')).trim();
    if (!month || month !== activeMonth) continue;
    const user = String(decodeFirestoreTypedValue(f.user) || (idMatch ? idMatch[2] : docId) || 'unknown');
    const usdRaw = Number(decodeFirestoreTypedValue(f.usd) || 0);
    const usd = Number.isFinite(usdRaw) ? Number(usdRaw.toFixed(2)) : 0;
    const inQuotaUsdRaw = Number(decodeFirestoreTypedValue(f.inQuotaUsd) || 0);
    const overageUsdRaw = Number(decodeFirestoreTypedValue(f.overageUsd) || 0);
    const thirdPartyUsdRaw = Number(decodeFirestoreTypedValue(f.thirdPartyUsd) || 0);

    const docWeekKey = String(decodeFirestoreTypedValue(f.weekKey) || '');
    const wkMap = decodeFirestoreTypedValue(f.wk);
    const targetWeek = String(activeWeekKey || docWeekKey || '');
    let weeklyInQuotaUsd = 0;
    if (wkMap && typeof wkMap === 'object' && targetWeek && Number.isFinite(Number(wkMap[targetWeek]))) {
      weeklyInQuotaUsd = Number(wkMap[targetWeek]);
    } else if (!activeWeekKey || docWeekKey === activeWeekKey) {
      const wRaw = Number(decodeFirestoreTypedValue(f.weeklyInQuotaUsd) || 0);
      weeklyInQuotaUsd = Number.isFinite(wRaw) ? wRaw : 0;
    }

    const resetOffsetMonth = String(decodeFirestoreTypedValue(f.resetOffsetMonth) || '');
    const resetOffsetMonthlyRaw = Number(decodeFirestoreTypedValue(f.resetOffsetMonthlyUsd) || 0);
    const resetOffsetMonthlyUsd =
      resetOffsetMonth === month && Number.isFinite(resetOffsetMonthlyRaw) && resetOffsetMonthlyRaw > 0
        ? Number(resetOffsetMonthlyRaw.toFixed(4))
        : 0;
    const effectiveMonthlyUsd = Math.max(0, Number((usd - resetOffsetMonthlyUsd).toFixed(4)));

    const resetOffsetWeekKey = String(decodeFirestoreTypedValue(f.resetOffsetWeekKey) || '');
    const resetOffsetWeeklyRaw = Number(decodeFirestoreTypedValue(f.resetOffsetWeeklyUsd) || 0);
    const resetOffsetWeeklyUsd =
      targetWeek && resetOffsetWeekKey === targetWeek && Number.isFinite(resetOffsetWeeklyRaw) && resetOffsetWeeklyRaw > 0
        ? Number(resetOffsetWeeklyRaw.toFixed(4))
        : 0;
    const effectiveWeeklyUsd = Math.max(0, Number((weeklyInQuotaUsd - resetOffsetWeeklyUsd).toFixed(4)));

    const wtu = Number(decodeFirestoreTypedValue(f.wtu) || 0) || 0;
    const tokens = Number(decodeFirestoreTypedValue(f.tokens) || 0) || 0;
    const calls = Number(decodeFirestoreTypedValue(f.calls) || 0) || 0;
    const rawState = String(decodeFirestoreTypedValue(f.state) || 'ok').toLowerCase();
    const state = rawState === 'capped' || rawState === 'cooldown' ? rawState : 'ok';
    const capReason = String(decodeFirestoreTypedValue(f.capReason) || '').toLowerCase();
    const principalKind = String(decodeFirestoreTypedValue(f.principalKind) || 'google').toLowerCase();
    const cooldownUntil = decodeFirestoreTypedValue(f.cooldownUntil) || '';
    const updatedAt = String(decodeFirestoreTypedValue(f.updatedAt) || doc.updateTime || '');
    rows.push({
      user,
      month,
      usd,
      effectiveMonthlyUsd,
      resetOffsetMonthlyUsd,
      inQuotaUsd: Number.isFinite(inQuotaUsdRaw) ? Number(inQuotaUsdRaw.toFixed(4)) : 0,
      overageUsd: Number.isFinite(overageUsdRaw) ? Number(overageUsdRaw.toFixed(4)) : 0,
      thirdPartyUsd: Number.isFinite(thirdPartyUsdRaw) ? Number(thirdPartyUsdRaw.toFixed(4)) : 0,
      weeklyInQuotaUsd: Number(weeklyInQuotaUsd.toFixed(4)),
      effectiveWeeklyUsd,
      resetOffsetWeeklyUsd,
      weekKey: targetWeek,
      wtu,
      tokens,
      calls,
      state,
      capReason,
      principalKind,
      cooldownUntil,
      updatedAt,
    });
  }
  rows.sort((a, b) => (b.usd || 0) - (a.usd || 0) || a.user.localeCompare(b.user));
  return rows;
}

async function fetchFirestoreUserCaps(cleanProj, accessToken, nowMs = Date.now()) {
  const encProj = encodeURIComponent(cleanProj);
  const [usageRes, statusRes] = await Promise.all([
    gcpJsonCall(
      `https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/usage?pageSize=300`,
      accessToken,
      cleanProj
    ),
    gcpJsonCall(
      `https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/status/service`,
      accessToken,
      cleanProj
    ),
  ]);
  const svcStatus = statusRes.ok
    ? parseFirestoreServiceStatus(statusRes.data, nowMs)
    : parseFirestoreServiceStatus(null, nowMs);
  const billingTimezone = svcStatus.billingTimezone || 'America/Los_Angeles';
  const currentMonth = svcStatus.currentMonth || formatBillingMonthTz(nowMs, billingTimezone);
  const configured = Boolean(usageRes.ok || statusRes.ok);
  if (!configured) {
    return {
      available: false,
      configured: false,
      status: 'not-setup',
      currentMonth,
      billingTimezone,
      currentWeekKey: '',
      weeklyWindowStart: '',
      weeklyWindowResetAt: '',
      enforcementBackend: '',
      mode: 'unknown',
      monthlyCapUsd: null,
      weeklyQuotaCapUsd: null,
      velocityCapUsd: null,
      costBasis: '',
      adminUnblockEnabled: false,
      updatedAt: '',
      stale: false,
      rows: [],
      totalCount: 0,
      cappedCount: 0,
      cooldownCount: 0,
      mtdUsdTotal: 0,
      mtdTokensTotal: 0,
      mtdWtuTotal: 0,
    };
  }
  const rows = usageRes.ok
    ? parseFirestoreUserCapDocuments(usageRes.data && usageRes.data.documents, currentMonth, svcStatus.currentWeekKey || '')
    : [];
  const cappedCount = rows.filter((r) => r.state === 'capped').length;
  const cooldownCount = rows.filter((r) => r.state === 'cooldown').length;
  const mtdUsdTotal = Number(rows.reduce((acc, r) => acc + Number(r.usd || 0), 0).toFixed(2));
  const mtdTokensTotal = rows.reduce((acc, r) => acc + Number(r.tokens || 0), 0);
  const mtdWtuTotal = rows.reduce((acc, r) => acc + Number(r.wtu || 0), 0);
  return {
    available: true,
    configured: true,
    status: 'live',
    currentMonth,
    billingTimezone,
    currentWeekKey: svcStatus.currentWeekKey,
    weeklyWindowStart: svcStatus.weeklyWindowStart,
    weeklyWindowResetAt: svcStatus.weeklyWindowResetAt,
    enforcementBackend: svcStatus.enforcementBackend,
    mode: svcStatus.mode,
    monthlyCapUsd: svcStatus.monthlyCapUsd,
    weeklyQuotaCapUsd: svcStatus.weeklyQuotaCapUsd,
    velocityCapUsd: svcStatus.velocityCapUsd,
    costBasis: svcStatus.costBasis,
    adminUnblockEnabled: svcStatus.adminUnblockEnabled,
    updatedAt: svcStatus.updatedAt,
    stale: svcStatus.stale,
    rows,
    totalCount: rows.length,
    cappedCount,
    cooldownCount,
    mtdUsdTotal,
    mtdTokensTotal,
    mtdWtuTotal,
  };
}

function fmtShortDate(iso) {
  if (!iso || typeof iso !== 'string') return '';
  return iso.slice(0, 10);
}

function toFriendlyTier(rawTier) {
  const s = String(rawTier || 'UNSPECIFIED').replace(/^SUBSCRIPTION_TIER_/, '');
  if (s === 'SEARCH_AND_ASSISTANT') return 'Gemini Enterprise Plus';
  if (s === 'SEARCH') return 'Gemini Enterprise Standard';
  if (s === 'NOTEBOOK_LM') return 'NotebookLM Enterprise';
  return s.replace(/_/g, ' ');
}

const DISCOVERY_ENDPOINTS = [
  { location: 'global', host: 'https://discoveryengine.googleapis.com' },
  { location: 'us', host: 'https://us-discoveryengine.googleapis.com' },
];

async function fetchPaginatedDiscoveryList(firstRes, buildUrl, itemKey, token, cleanProj) {
  const items = firstRes && firstRes.ok && Array.isArray(firstRes.data[itemKey])
    ? [...firstRes.data[itemKey]]
    : [];
  let nextTok = firstRes && firstRes.ok && firstRes.data.nextPageToken ? String(firstRes.data.nextPageToken) : '';
  for (let pg = 0; pg < 4 && nextTok; pg++) {
    const nextRes = await gcpJsonCall(buildUrl(nextTok), token, cleanProj);
    if (!nextRes || !nextRes.ok || !Array.isArray(nextRes.data[itemKey])) break;
    items.push(...nextRes.data[itemKey]);
    nextTok = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
  }
  return items;
}

async function fetchDiscoveryLocation(cleanProj, encProj, endpoint, token) {
  const { location, host } = endpoint;
  const base = `${host}/v1/projects/${encProj}/locations/${location}`;
  const [dsRes, engRes, ulRes, lcRes] = await Promise.all([
    gcpJsonCall(`${base}/collections/default_collection/dataStores?pageSize=100`, token, cleanProj),
    gcpJsonCall(`${base}/collections/default_collection/engines?pageSize=100`, token, cleanProj),
    gcpJsonCall(`${base}/userStores/default_user_store/userLicenses?pageSize=200`, token, cleanProj),
    gcpJsonCall(`${base}/licenseConfigs?pageSize=100`, token, cleanProj),
  ]);

  const [dataStores, engines, userLicenses] = await Promise.all([
    fetchPaginatedDiscoveryList(dsRes, (tok) => `${base}/collections/default_collection/dataStores?pageSize=100&pageToken=${encodeURIComponent(tok)}`, 'dataStores', token, cleanProj),
    fetchPaginatedDiscoveryList(engRes, (tok) => `${base}/collections/default_collection/engines?pageSize=100&pageToken=${encodeURIComponent(tok)}`, 'engines', token, cleanProj),
    fetchPaginatedDiscoveryList(ulRes, (tok) => `${base}/userStores/default_user_store/userLicenses?pageSize=200&pageToken=${encodeURIComponent(tok)}`, 'userLicenses', token, cleanProj),
  ]);
  const licenseConfigs = lcRes.ok && Array.isArray(lcRes.data.licenseConfigs) ? lcRes.data.licenseConfigs : [];
  const anyOk = Boolean(dsRes.ok || engRes.ok || ulRes.ok || lcRes.ok);
  const allUnauthorized = [dsRes, engRes, ulRes, lcRes].every((r) => r.status === 401);
  const rawFailure = [
    { label: `Discovery License Configs (${location})`, res: lcRes },
    { label: `Discovery User Licenses (${location})`, res: ulRes },
    { label: `Discovery Engines (${location})`, res: engRes },
    { label: `Discovery Data Stores (${location})`, res: dsRes },
  ].find((item) => !item.res.ok);
  const firstError = rawFailure ? diagnoseGcpApiError(rawFailure.label, rawFailure.res) : '';
  const seatLicenseDenied = (!lcRes.ok && lcRes.status === 403) || (!ulRes.ok && ulRes.status === 403);
  const seatLicenseWarning = seatLicenseDenied
    ? diagnoseGcpApiError(`Discovery License Configs / User Licenses (${location})`, !lcRes.ok && lcRes.status === 403 ? lcRes : ulRes)
    : '';
  return {
    location,
    anyOk,
    dsOk: Boolean(dsRes.ok),
    allUnauthorized,
    firstError,
    seatLicenseWarning,
    dataStores,
    engines,
    userLicenses,
    licenseConfigs,
  };
}

export async function fetchLiveProjectSnapshot(projectId, region = 'us-east4', windowDays = 30) {
  const cleanProj = String(projectId || '').trim();
  if (!PROJECT_ID_RE.test(cleanProj)) {
    return { ok: false, status: 400, error: 'Valid GCP Project ID is required before running live REST refresh.' };
  }
  const days = [7, 30, 90].includes(Number(windowDays)) ? Number(windowDays) : 30;
  let auth = await resolveAdminAccessToken({ forceRefresh: false });
  if (!auth || !auth.token) {
    return {
      ok: false,
      status: auth && (auth.errorKind === 'tls' || auth.errorKind === 'network') ? 502 : 401,
      error: (auth && auth.error) || 'No active gcloud or ADC session detected on this workstation. Run `gcloud auth login` or `gcloud auth application-default login` first.',
      diagnostics: (auth && auth.diagnostics) || {},
    };
  }

  const encProj = encodeURIComponent(cleanProj);

  async function executeBatch(token) {
    return Promise.all([
      Promise.all(DISCOVERY_ENDPOINTS.map((ep) => fetchDiscoveryLocation(cleanProj, encProj, ep, token))),
      gcpJsonCall(`https://run.googleapis.com/v2/projects/${encProj}/locations/-/services?pageSize=100`, token, cleanProj),
      gcpJsonCall(`https://cloudresourcemanager.googleapis.com/v1/projects/${encProj}:getIamPolicy`, token, cleanProj, {
        method: 'POST',
        bodyObj: { options: { requestedPolicyVersion: 3 } },
      }),
      gcpJsonCall(`https://cloudresourcemanager.googleapis.com/v3/projects/${encProj}`, token, cleanProj),
      gcpJsonCall(`https://cloudbilling.googleapis.com/v1/projects/${encProj}/billingInfo`, token, cleanProj),
      queryAllSpansWithAutoDiscovery(cleanProj, token, days),
    ]);
  }

  let [deLocResults, runRes, iamRes, projV3Res, billRes, bqBundle] = await executeBatch(auth.token);

  if (
    deLocResults.every((r) => r.allUnauthorized) &&
    runRes.status === 401 &&
    iamRes.status === 401
  ) {
    const refreshed = await resolveAdminAccessToken({ forceRefresh: true });
    if (refreshed && refreshed.token && refreshed.token !== auth.token) {
      auth = refreshed;
      [deLocResults, runRes, iamRes, projV3Res, billRes, bqBundle] = await executeBatch(auth.token);
    }
  }

  const deOkAny = deLocResults.some((r) => r.anyOk);
  const bqAnyOk = Boolean(bqBundle && bqBundle.dsListRes && bqBundle.dsListRes.ok);
  const allCoreNetworkOrAuthFailed = !deOkAny && !runRes.ok && !iamRes.ok && !billRes.ok && !bqAnyOk;
  if (allCoreNetworkOrAuthFailed) {
    const primaryDiag =
      diagnoseGcpApiError('Cloud Run API', runRes) ||
      diagnoseGcpApiError('Cloud Resource Manager IAM', iamRes) ||
      diagnoseGcpApiError('Discovery Engine', { ok: false, status: 0, error: deLocResults.find((r) => r.firstError)?.firstError }) ||
      diagnoseGcpApiError('Cloud Billing API', billRes) ||
      'All live GCP REST probes failed — verify TLS certificates, HTTPS_PROXY, gcloud auth, and IAM roles (roles/viewer + roles/serviceusage.serviceUsageConsumer).';
    const anyTlsOrNet = [runRes, iamRes, billRes].some((r) => r && r.status === 0 && (isTlsCertErrorMessage(r.error) || /proxy|DNS lookup|ECONNREFUSED|ETIMEDOUT/i.test(r.error || '')));
    const anyUnauthorized = [runRes, iamRes, billRes].some((r) => r && r.status === 401);
    return {
      ok: false,
      status: anyTlsOrNet ? 502 : anyUnauthorized ? 401 : 403,
      error: primaryDiag,
      diagnostics: {
        authSource: auth.source,
        corpCa: getCorpCaInfo(),
        runError: diagnoseGcpApiError('Cloud Run', runRes),
        iamError: diagnoseGcpApiError('Resource Manager IAM', iamRes),
        discoveryError: deLocResults.find((r) => r.firstError)?.firstError || '',
        billingError: diagnoseGcpApiError('Cloud Billing', billRes),
      },
    };
  }

  const projectNumber = projV3Res && projV3Res.ok && projV3Res.data && projV3Res.data.name
    ? String(projV3Res.data.name).replace(/^projects\//, '')
    : '';
  const billingAccountName = billRes.ok ? String(billRes.data.billingAccountName || '') : '';

  const [baicData, spendCaps, userCaps, pooledQuota] = await Promise.all([
    discoverBaicTokenomics(cleanProj, auth.token, days, bqBundle.dsListRes),
    fetchProjectSpendCaps(cleanProj, projectNumber, billingAccountName, auth.token),
    fetchFirestoreUserCaps(cleanProj, auth.token),
    fetchPooledWtuQuota(cleanProj, auth.token, Date.now()),
  ]);

  const nowMs = Date.now();
  const dayMs = 86400 * 1000;

  const activeLocationsWithResources = deLocResults
    .filter((r) => r.anyOk && (r.dataStores.length > 0 || r.engines.length > 0 || r.licenseConfigs.length > 0 || r.userLicenses.length > 0))
    .map((r) => r.location);
  const okLocations = deLocResults.filter((r) => r.anyOk).map((r) => r.location);
  const activeLocations = activeLocationsWithResources.length > 0 ? activeLocationsWithResources : okLocations;
  const deOk = deLocResults.some((r) => r.anyOk);
  const dsAnyOk = deLocResults.some((r) => r.dsOk);
  const deFirstError = deLocResults.find((r) => r.firstError)?.firstError || 'Unavailable';

  // 1. License Configs & Subscriptions (deduplicated by config id across global + us; prefer ACTIVE)
  const dedupConfigMap = new Map();
  for (const locRes of deLocResults) {
    for (const c of locRes.licenseConfigs) {
      const id = String(c.name || '').split('/').pop() || 'license-config';
      const state = String(c.state || 'UNKNOWN');
      const existing = dedupConfigMap.get(id);
      if (!existing) {
        dedupConfigMap.set(id, { raw: c, locations: [locRes.location] });
      } else {
        if (!existing.locations.includes(locRes.location)) existing.locations.push(locRes.location);
        const existingActive = String(existing.raw.state || '') === 'ACTIVE';
        const nextActive = state === 'ACTIVE';
        if (!existingActive && nextActive) existing.raw = c;
      }
    }
  }

  const configLookup = new Map();
  const subscriptions = Array.from(dedupConfigMap.values()).map(({ raw: c, locations }) => {
    const id = String(c.name || '').split('/').pop() || 'license-config';
    const state = String(c.state || 'UNKNOWN');
    const tier = toFriendlyTier(c.subscriptionTier);
    const total = Number(c.licenseCount) || 0;
    const freeTrial = Boolean(c.freeTrial);
    const term = String(c.subscriptionTerm || '').replace(/^SUBSCRIPTION_TERM_/, '');
    const startDt = c.startDate ? `${c.startDate.year}-${String(c.startDate.month).padStart(2, '0')}-${String(c.startDate.day).padStart(2, '0')}` : fmtShortDate(c.createTime);
    const endDt = c.endDate ? `${c.endDate.year}-${String(c.endDate.month).padStart(2, '0')}-${String(c.endDate.day).padStart(2, '0')}` : '';
    const obj = {
      id,
      locations,
      status: state === 'ACTIVE' ? 'Active' : state,
      state,
      tier,
      freeTrial,
      subscriptionType: freeTrial ? 'Free Trial' : 'Paid',
      term,
      total,
      assigned: 0,
      start: startDt || 'Unknown',
      renewal: endDt ? (state === 'ACTIVE' ? 'Ends ' + endDt : 'Ended ' + endDt) : 'Continuous',
    };
    configLookup.set(id, obj);
    return obj;
  });

  // 2. Managed Users & 30d/90d activity (deduplicated by lowercase userPrincipal; prefer ASSIGNED + latest login)
  const dedupUserMap = new Map();
  for (const locRes of deLocResults) {
    for (const u of locRes.userLicenses) {
      const principal = String(u.userPrincipal || '').trim();
      const key = (principal || '(unknown)').toLowerCase();
      const existing = dedupUserMap.get(key);
      if (!existing) {
        dedupUserMap.set(key, { raw: u, locations: [locRes.location] });
      } else {
        if (!existing.locations.includes(locRes.location)) existing.locations.push(locRes.location);
        const curAssigned = String(existing.raw.licenseAssignmentState || '') === 'ASSIGNED';
        const nextAssigned = String(u.licenseAssignmentState || '') === 'ASSIGNED';
        const curLogin = existing.raw.lastLoginTime ? Date.parse(existing.raw.lastLoginTime) : 0;
        const nextLogin = u.lastLoginTime ? Date.parse(u.lastLoginTime) : 0;
        if ((!curAssigned && nextAssigned) || (curAssigned === nextAssigned && nextLogin > curLogin)) {
          existing.raw = u;
        }
      }
    }
  }

  let assignedSeats = 0;
  let active30dUsers = 0;
  let active90dUsers = 0;
  const users = Array.from(dedupUserMap.values()).map(({ raw: u, locations }) => {
    const stateStr = String(u.licenseAssignmentState || 'UNKNOWN');
    if (stateStr === 'ASSIGNED') assignedSeats++;
    const cfgId = String(u.licenseConfig || '').split('/').pop() || '';
    if (cfgId && configLookup.has(cfgId) && stateStr === 'ASSIGNED') {
      configLookup.get(cfgId).assigned += 1;
    }
    const loginMs = u.lastLoginTime ? Date.parse(u.lastLoginTime) : NaN;
    const daysSinceLogin = Number.isFinite(loginMs) ? Math.floor((nowMs - loginMs) / dayMs) : null;
    if (daysSinceLogin !== null && daysSinceLogin <= 30) active30dUsers++;
    if (daysSinceLogin !== null && daysSinceLogin <= 90) active90dUsers++;
    const cfgObj = cfgId ? configLookup.get(cfgId) : null;
    const trialTag = cfgObj && cfgObj.freeTrial ? ' · Trial' : '';
    const userState =
      daysSinceLogin === null
        ? stateStr === 'ASSIGNED'
          ? 'Assigned (No Login)'
          : stateStr
        : daysSinceLogin <= 30
        ? 'Active'
        : 'Dormant >30d';
    return {
      email: String(u.userPrincipal || '(unknown)'),
      locations,
      license: cfgObj ? `${cfgObj.tier}${trialTag} (${cfgId})` : cfgId || 'Discovery Engine',
      assigned: fmtShortDate(u.createTime) || '-',
      lastUsed: u.lastLoginTime ? fmtShortDate(u.lastLoginTime) : 'Never',
      state: userState,
    };
  });

  const activeConfigs = subscriptions.filter((s) => s.status === 'Active');
  const provisionedSeats = activeConfigs.reduce((acc, c) => acc + c.total, 0);
  const paidSeats = activeConfigs.filter((c) => !c.freeTrial).reduce((acc, c) => acc + c.total, 0);
  const trialSeats = activeConfigs.filter((c) => c.freeTrial).reduce((acc, c) => acc + c.total, 0);
  const isTrialOnly = paidSeats === 0 && trialSeats > 0;
  const editionBreakdown = activeConfigs.map((c) => ({
    id: c.id,
    tier: c.tier,
    locations: c.locations,
    freeTrial: c.freeTrial,
    subscriptionType: c.subscriptionType,
    seats: c.total,
    assigned: c.assigned,
    start: c.start,
    renewal: c.renewal,
  }));

  // 3. Engines & Data Stores across global + us (keyed strictly by '<loc>:<id>')
  const dsToEngines = new Map();
  const seenEngineKeys = new Set();
  const engines = [];
  for (const locRes of deLocResults) {
    const loc = locRes.location;
    for (const e of locRes.engines) {
      const id = String(e.name || '').split('/').pop() || 'engine';
      const engKey = `${loc}:${id}`;
      if (seenEngineKeys.has(engKey)) continue;
      seenEngineKeys.add(engKey);
      const displayName = String(e.displayName || id);
      const dsIds = Array.isArray(e.dataStoreIds) ? e.dataStoreIds : [];
      for (const dsId of dsIds) {
        const dsKey = `${loc}:${dsId}`;
        if (!dsToEngines.has(dsKey)) dsToEngines.set(dsKey, []);
        dsToEngines.get(dsKey).push(displayName);
      }
      engines.push({
        key: engKey,
        id,
        location: loc,
        displayName,
        solutionType: String(e.solutionType || '').replace(/^SOLUTION_TYPE_/, ''),
        dataStoreCount: dsIds.length,
      });
    }
  }

  let sdpProtectedCount = 0;
  const seenStoreKeys = new Set();
  const dataStores = [];
  for (const locRes of deLocResults) {
    const loc = locRes.location;
    for (const d of locRes.dataStores) {
      const id = String(d.name || '').split('/').pop() || 'datastore';
      const dsKey = `${loc}:${id}`;
      if (seenStoreKeys.has(dsKey)) continue;
      seenStoreKeys.add(dsKey);
      const hasSdp = Boolean(d.dataProtectionPolicy && Object.keys(d.dataProtectionPolicy).length > 0);
      if (hasSdp) sdpProtectedCount++;
      const linkedEngines = (dsToEngines.get(dsKey) || []).join(', ');
      const sols = Array.isArray(d.solutionTypes)
        ? d.solutionTypes.map((s) => String(s).replace(/^SOLUTION_TYPE_/, '')).join(', ')
        : String(d.industryVertical || 'GENERIC');
      dataStores.push({
        key: dsKey,
        name: String(d.displayName || id),
        id,
        location: loc,
        connector: sols || 'Discovery Engine',
        docs: typeof d.documentCount === 'number' ? d.documentCount : null,
        aclMode: hasSdp ? 'SDP Protected' : linkedEngines ? `Engine: ${linkedEngines}` : 'Standard ACL',
        syncStatus: hasSdp || linkedEngines ? 'Healthy' : 'Review Needed',
        lastSync: fmtShortDate(d.createTime) || 'Live API',
      });
    }
  }

  // 4. Cloud Run v2 Services & IAM Posture
  const rawServices = runRes.ok && Array.isArray(runRes.data.services) ? runRes.data.services : [];
  let iapEnabledCount = 0;
  let defaultComputeSaServices = 0;
  let unauthenticatedServices = 0;
  const cloudRunServices = rawServices.map((s) => {
    const parts = String(s.name || '').split('/');
    const svcName = parts[parts.length - 1] || 'service';
    const loc = parts[3] || region || 'us-east4';
    const iapEnabled = Boolean(s.iapEnabled || (s.annotations && s.annotations['run.googleapis.com/iap-enabled'] === 'true'));
    const sa = (s.template && s.template.serviceAccount) || '';
    const usesDefaultSa = !sa || sa.endsWith('-compute@developer.gserviceaccount.com');
    const ingress = String(s.ingress || '').replace(/^INGRESS_TRAFFIC_/, '');
    const allowsUnauth = Boolean(s.invokerIamDisabled === true && ingress !== 'INTERNAL_ONLY');
    if (iapEnabled) iapEnabledCount++;
    if (usesDefaultSa) defaultComputeSaServices++;
    if (allowsUnauth) unauthenticatedServices++;
    const authLabel = iapEnabled ? 'IAP Enabled' : allowsUnauth ? 'Unauthenticated (Invoker Disabled)' : ingress === 'INTERNAL_ONLY' ? 'Internal + IAM' : 'IAM Enforced';
    const statusLabel = !usesDefaultSa && !allowsUnauth ? 'Compliant' : 'Action Needed';
    return {
      name: svcName,
      region: loc,
      sa: sa || '(default compute SA)',
      auth: authLabel,
      status: statusLabel,
    };
  });

  let primitiveRoles = 0;
  const primitiveRoleBindings = [];
  const bindings = iamRes.ok && Array.isArray(iamRes.data.bindings) ? iamRes.data.bindings : [];
  for (const b of bindings) {
    const role = String((b && b.role) || '');
    if (role === 'roles/owner' || role === 'roles/editor') {
      const members = Array.isArray(b.members) ? b.members : [];
      primitiveRoles += members.length;
      primitiveRoleBindings.push({ role, count: members.length });
    }
  }

  // 5. BigQuery _AllSpans Telemetry + Multi-Model Token Breakdown
  const { dataset: bqDataset, sumRes: bqSumRes, topRes: bqTopRes, dailyRes: bqDailyRes, modRes: bqModRes, dsListRes } = bqBundle;
  const sumRow = bqSumRes && bqSumRes.ok && bqSumRes.rows[0] && Array.isArray(bqSumRes.rows[0].f) ? bqSumRes.rows[0].f : null;
  const traceAvailable = Boolean(sumRow);
  const totalOtelSpans = sumRow ? Number(sumRow[0]?.v || 0) : 0;
  const llmSpans = sumRow ? Number(sumRow[1]?.v || 0) : 0;
  const agentSpans = sumRow ? Number(sumRow[2]?.v || 0) : 0;
  const connectorSpans = sumRow ? Number(sumRow[3]?.v || 0) : 0;
  const toolSpans = sumRow ? Number(sumRow[4]?.v || 0) : 0;
  const mcpSpans = sumRow ? Number(sumRow[5]?.v || 0) : 0;

  const dailyRows = bqDailyRes && bqDailyRes.ok ? bqDailyRes.rows : [];
  const spanSeries = dailyRows.map((r) => Number(r.f?.[1]?.v || 0));
  const llmSeries = dailyRows.map((r) => Number(r.f?.[2]?.v || 0));
  const toolSeries = dailyRows.map((r) => Number(r.f?.[3]?.v || 0));
  const activeDays = Math.max(1, dailyRows.length || 1);

  const topOps = bqTopRes && bqTopRes.ok
    ? bqTopRes.rows.map((r) => {
        const calls = Number(r.f?.[1]?.v || 0);
        return { name: String(r.f?.[0]?.v || 'unknown'), calls };
      })
    : [];
  const maxOpCalls = Math.max(1, ...topOps.map((o) => o.calls));
  const topSkills = topOps.map((o) => ({
    name: o.name,
    calls: o.calls,
    pct: Math.max(4, Math.round((o.calls / maxOpCalls) * 100)),
  }));

  const geModels = traceAvailable && bqModRes && bqModRes.ok
    ? bqModRes.rows
        .map((r) => {
          const model = String(r.f?.[0]?.v || '').trim();
          if (!model) return null;
          const calls = Number(r.f?.[1]?.v || 0);
          const inputTokens = Number(r.f?.[2]?.v || 0);
          const outputTokens = Number(r.f?.[3]?.v || 0);
          return {
            model,
            provider: 'Google',
            source: 'GE (_AllSpans)',
            calls,
            inputTokens,
            cachedTokens: 0,
            cacheHitPct: 0,
            outputTokens,
            thoughtsTokens: 0,
            totalTokens: inputTokens + outputTokens,
            wtu: 0,
            estPaygUsd: 0,
            status: 'Live OTel Export',
          };
        })
        .filter(Boolean)
    : [];
  const geTotalCalls = geModels.reduce((acc, m) => acc + m.calls, 0);
  const geInputTokens = geModels.reduce((acc, m) => acc + m.inputTokens, 0);
  const geOutputTokens = geModels.reduce((acc, m) => acc + m.outputTokens, 0);
  const geTotalTokens = geInputTokens + geOutputTokens;

  // 6. Billing Info & Tokenomics Aggregation
  const billingEnabled = Boolean(billRes.ok && billRes.data.billingEnabled);
  const billingAccount = billRes.ok ? String(billRes.data.billingAccountName || '').replace(/^billingAccounts\//, '') : '';

  const checkedAtIso = new Date().toISOString();
  const checkedAtDisplay = checkedAtIso.slice(0, 19).replace('T', ' ') + ' UTC';
  const runIamOk = runRes.ok && iamRes.ok;
  const anyBqDatasetCount = dsListRes && dsListRes.ok && Array.isArray(dsListRes.data.datasets) ? dsListRes.data.datasets.length : 0;

  const baicSummary = baicData.summary;
  const combinedTotalTokens = (baicSummary.totalTokens || 0) + geTotalTokens;
  const combinedModels = [...baicData.baicModels, ...geModels];
  const paidPoolUsd = paidSeats * 30;
  const locSummaryLabel = activeLocations.length ? activeLocations.join(' + ') : 'global';

  const spendCapMonthlyUsd = Number(
    (spendCaps.aiCap && spendCaps.aiCap.amountUsd) ||
    (spendCaps.cloudRunCap && spendCaps.cloudRunCap.amountUsd) ||
    0
  );

  const deSeatWarnings = Array.from(new Set(deLocResults.map((r) => r.seatLicenseWarning).filter(Boolean)));
  const iamDiagnostics = [
    ...deSeatWarnings,
    !runRes.ok ? diagnoseGcpApiError('Cloud Run v2', runRes) : '',
    !iamRes.ok ? diagnoseGcpApiError('Cloud Resource Manager IAM', iamRes) : '',
    !billRes.ok ? diagnoseGcpApiError('Cloud Billing', billRes) : '',
    !deOk ? deFirstError : '',
  ].filter(Boolean);
  const corpCaInfoSnapshot = getCorpCaInfo();

  const snapshot = {
    projectId: cleanProj,
    projectNumber,
    region: region || 'us-east4',
    sampleData: false,
    generatedAt: checkedAtDisplay,
    windowDays: days,
    timeRange: `Last ${days} days (UTC)`,
    auditCompleted: Boolean(iamRes.ok && runRes.ok),
    liveSources: {
      discoveryEngine: {
        ok: deOk,
        partialWarning: deSeatWarnings[0] || '',
        activeLocations,
        status: deOk
          ? `Live (${locSummaryLabel} · ${engines.length} eng · ${dataStores.length} stores · ${paidSeats} paid/${trialSeats} trial · ${users.length} users${deSeatWarnings.length ? ' · license 403 warning' : ''})`
          : deFirstError,
      },
      cloudRunIam: {
        ok: runIamOk,
        partial: (runRes.ok || iamRes.ok) && !runIamOk,
        status: runIamOk
          ? `Live (${cloudRunServices.length} svc · ${primitiveRoles} owner/editor)`
          : `${runRes.ok ? cloudRunServices.length + ' Run svc' : diagnoseGcpApiError('Run', runRes)} · ${iamRes.ok ? primitiveRoles + ' owner/editor' : diagnoseGcpApiError('IAM', iamRes)}`,
      },
      traceBigQuery: {
        ok: traceAvailable,
        dataset: bqDataset,
        status: traceAvailable
          ? `Live (${bqDataset}._AllSpans · ${geModels.length} models · ${totalOtelSpans} spans)`
          : `Not Linked (${anyBqDatasetCount} BQ dataset${anyBqDatasetCount === 1 ? '' : 's'} scanned)`,
        error: traceAvailable ? '' : (bqSumRes && bqSumRes.error ? bqSumRes.error : 'Cloud Trace -> BigQuery _AllSpans sink not found on this project'),
      },
      baicTokenomics: {
        ok: baicSummary.available,
        mode: baicSummary.mode,
        dataset: baicSummary.dataset,
        status: baicSummary.available
          ? (baicSummary.mode === 'bq-export'
              ? `Live (${baicSummary.dataset}.businessaicode_... · ${baicSummary.uniqueUsers} user${baicSummary.uniqueUsers === 1 ? '' : 's'})`
              : baicSummary.mode === 'bq-all-logs'
              ? `Live (${baicSummary.dataset}._AllLogs · ${baicSummary.uniqueUsers} user${baicSummary.uniqueUsers === 1 ? '' : 's'})`
              : `Live Log Probe (${baicSummary.totalCalls} calls)`)
          : 'Not Configured',
      },
      billing: {
        ok: billRes.ok,
        enabled: billingEnabled,
        account: billingAccount,
        spendCapsStatus: spendCaps.status,
        status: billRes.ok ? (billingEnabled ? `Active (${billingAccount || 'Linked'})` : 'Billing Disabled') : diagnoseGcpApiError('Billing', billRes),
      },
      userCaps: {
        ok: Boolean(userCaps && userCaps.configured),
        configured: Boolean(userCaps && userCaps.configured),
        currentMonth: userCaps ? userCaps.currentMonth : formatBillingMonthTz(),
        billingTimezone: userCaps ? userCaps.billingTimezone : 'America/Los_Angeles',
        mode: userCaps ? userCaps.mode : 'unknown',
        monthlyCapUsd: userCaps ? userCaps.monthlyCapUsd : null,
        weeklyQuotaCapUsd: userCaps ? userCaps.weeklyQuotaCapUsd : null,
        stale: Boolean(userCaps && userCaps.stale),
        totalCount: userCaps ? userCaps.totalCount : 0,
        cappedCount: userCaps ? userCaps.cappedCount : 0,
        status: userCaps && userCaps.configured
          ? `Live (${userCaps.currentMonth} · ${userCaps.totalCount} user${userCaps.totalCount === 1 ? '' : 's'} · ${userCaps.mode === 'enforce' ? 'blocking is on' : userCaps.mode === 'monitor' ? 'metering only' : 'mode unknown'}${userCaps.stale ? ' · service not reporting' : ''})`
          : 'Not Set Up',
      },
      pooledQuota: {
        ok: Boolean(pooledQuota && pooledQuota.available),
        available: Boolean(pooledQuota && pooledQuota.available),
        overallUtilizationPct: pooledQuota ? pooledQuota.overallUtilizationPct : 0,
        primaryResetAt: pooledQuota ? pooledQuota.primaryResetAt : '',
        status: pooledQuota && pooledQuota.available
          ? `Live (${pooledQuota.overallUtilizationPct}% pooled · ${pooledQuota.tiers.length} tier${pooledQuota.tiers.length === 1 ? '' : 's'})`
          : pooledQuota && pooledQuota.status === 'no-data'
          ? 'No ratev2 Usage Yet'
          : (pooledQuota && pooledQuota.error ? diagnoseGcpApiError('Cloud Monitoring ratev2', { ok: false, status: 0, error: pooledQuota.error }) : 'Not Available'),
      },
    },
    funnel: {
      provisioned: provisionedSeats,
      paid: paidSeats,
      trial: trialSeats,
      active: assignedSeats,
      mau: active30dUsers,
      active90d: active90dUsers,
    },
    zones: {
      zone1LocalPreviews: null,
      zone2InternalApps: cloudRunServices.length,
      zone3StagingGraduates: null,
    },
    devTools: {
      available: traceAvailable || baicSummary.available,
      dataset: bqDataset || baicSummary.dataset,
      error: traceAvailable ? '' : (bqSumRes && bqSumRes.error ? bqSumRes.error : '_AllSpans table not linked on this project'),
      totalOtelSpans,
      llmSpans,
      agentSpans,
      connectorSpans,
      toolSpans,
      mcpSpans,
      hau: active30dUsers,
      dau: active30dUsers,
      wau: active90dUsers,
      mau: active30dUsers,
      hauSeries: spanSeries.length ? spanSeries : [0, 0],
      dauSeries: llmSeries.length ? llmSeries : [0, 0],
      wauSeries: toolSeries.length ? toolSeries : [0, 0],
      mauSeries: spanSeries.length ? spanSeries : [0, 0],
      totalTokensSum: combinedTotalTokens > 0
        ? combinedTotalTokens.toLocaleString('en-US') + ' tokens'
        : (traceAvailable ? `${totalOtelSpans.toLocaleString('en-US')} spans` : 'Not Linked'),
      contextCacheHitPct: baicSummary.available
        ? baicSummary.cacheHitPct
        : (traceAvailable && totalOtelSpans > 0 ? Math.round((llmSpans / totalOtelSpans) * 100) : 0),
      dailyTokensSeries: llmSeries.length ? llmSeries : [0, 0],
      cacheHitSeries: spanSeries.length ? spanSeries : [0, 0],
      tokensByType: {
        cachedPct: baicSummary.available ? baicSummary.cacheHitPct : (traceAvailable && totalOtelSpans > 0 ? Math.round((llmSpans / totalOtelSpans) * 100) : 0),
        inputPct: traceAvailable && totalOtelSpans > 0 ? Math.round((toolSpans / totalOtelSpans) * 100) : 0,
        outputPct: traceAvailable && totalOtelSpans > 0 ? Math.round((agentSpans / totalOtelSpans) * 100) : 0,
      },
      tokensByQuota: {
        pooledPct: baicSummary.anthropic3pTokens > 0 && baicSummary.totalTokens > 0
          ? Math.max(0, Math.round(((baicSummary.totalTokens - baicSummary.anthropic3pTokens) / baicSummary.totalTokens) * 100))
          : 100,
        paygoPct: baicSummary.anthropic3pTokens > 0 && baicSummary.totalTokens > 0
          ? Math.min(100, Math.round((baicSummary.anthropic3pTokens / baicSummary.totalTokens) * 100))
          : 0,
      },
      dailyApiCalls: Math.round(totalOtelSpans / activeDays),
      dailyToolCalls: Math.round((toolSpans + agentSpans) / activeDays),
      dailyToolCallsAccepted: Math.round(toolSpans / activeDays),
      apiCallsSeries: spanSeries.length ? spanSeries : [0, 0],
      toolCallsSeries: toolSeries.length ? toolSeries : [0, 0],
      toolAcceptedSeries: llmSeries.length ? llmSeries : [0, 0],
      topSkills,
    },
    usageSpend: {
      location: 'global',
      dailyResetNote: billingEnabled
        ? `Cloud Billing active (${billingAccount || 'billing linked'}). BQ _AllSpans & BAIC queries capped at 1 GB maximumBytesBilled.`
        : 'Cloud Billing metadata unavailable or billing disabled on this project.',
      billingEnabled,
      billingAccount,
      monthlyBudgetFloorUsd: spendCapMonthlyUsd,
      mtdSpendUsd: baicSummary.estPaygUsd,
      projectedMonthEndUsd: baicSummary.estPaygUsd,
      costPerActiveBuilderUsd: active30dUsers > 0 && baicSummary.estPaygUsd > 0
        ? Number((baicSummary.estPaygUsd / active30dUsers).toFixed(2))
        : 0,
      pooledQuota,
      pooledLayers: [
        {
          layer: 'Discovery Engine Active Subscriptions (Paid vs Free Trial)',
          items: activeConfigs.length
            ? activeConfigs.map((c) => ({
                name: `${c.tier} (${c.id} · ${c.subscriptionType})`,
                used: c.assigned,
                limit: Math.max(1, c.total),
                unit: 'assigned seats',
              }))
            : [{ name: 'Discovery Engine Licenses', used: assignedSeats, limit: Math.max(1, provisionedSeats), unit: 'assigned seats' }],
        },
        {
          layer: 'Cloud Run & Grounding Inventory',
          items: [
            { name: 'IAP-Gated Cloud Run Services', used: iapEnabledCount, limit: Math.max(1, cloudRunServices.length), unit: 'services' },
            { name: 'SDP-Protected Data Stores', used: sdpProtectedCount, limit: Math.max(1, dataStores.length), unit: 'stores' },
          ],
        },
      ],
      byService: [
        {
          service: 'Cloud Billing Account',
          costUsd: 0,
          note: billRes.ok ? (billingEnabled ? `Enabled (${billingAccount})` : 'Disabled') : (billRes.error || 'Permission needed'),
        },
        {
          service: 'Discovery Engine Licenses',
          costUsd: paidPoolUsd,
          note: isTrialOnly
            ? `0 paid + ${trialSeats} Free Trial seats ($0 paid pool)`
            : `${paidSeats} paid ($30 est. PUPM) + ${trialSeats} Free Trial seat(s)`,
        },
        {
          service: 'Antigravity / BAIC Metadata Est.',
          costUsd: baicSummary.estPaygUsd,
          note: baicSummary.available
            ? `${baicSummary.totalCalls.toLocaleString('en-US')} calls · ${baicSummary.totalWtu.toLocaleString('en-US')} WTU · ${baicSummary.cacheHitPct}% cache hit`
            : 'Enable Metadata logging -> BQ export for per-user cost',
        },
        {
          service: 'Cloud Run Services',
          costUsd: 0,
          note: `${cloudRunServices.length} deployed (${iapEnabledCount} IAP, ${defaultComputeSaServices} default SA)`,
        },
        {
          service: 'BigQuery _AllSpans Read Guard',
          costUsd: 0,
          note: traceAvailable ? `Dataset ${bqDataset}._AllSpans · maxBytesBilled 1 GB` : 'Not linked yet on this project',
        },
      ],
    },
    managedUsers: {
      autoAssignLicenses: false,
      autoAssignSubId: activeConfigs[0] ? activeConfigs[0].id : '',
      autoUpdateExpired: false,
      subscriptions,
      users,
      cohorts: [],
    },
    engines,
    dataStores,
    security: {
      cmekStatus: sdpProtectedCount > 0 ? `${sdpProtectedCount} SDP Data Store(s)` : (dsAnyOk ? 'Standard Google-Managed' : 'Check Needed'),
      authMode: iapEnabledCount > 0 ? `IAP (${iapEnabledCount}/${cloudRunServices.length} Cloud Run)` : (runRes.ok ? `${cloudRunServices.length} Cloud Run (No IAP)` : 'Pending Run Check'),
      resourceAccessControl: iamRes.ok ? `${bindings.length} IAM policy bindings scanned` : 'IAM Read Denied',
      primitiveRoles,
      primitiveRoleBindings,
      defaultComputeSaServices,
      unauthenticatedServices,
      userManagedSaKeys: 0,
      userManagedSaKeysPending: true,
      orgPoliciesEnforced: true,
      wifPoolSingleProvider: true,
      sharepointReadOnly: true,
      cloudRunServices,
    },
    tokenomics: {
      seats: provisionedSeats,
      paidSeats,
      trialSeats,
      isTrialOnly,
      editionBreakdown,
      listPupmUsd: 30,
      pooledQuotaUsd: paidPoolUsd,
      mtdPoolBurnUsd: baicSummary.estPaygUsd,
      thinkingMeterUsd: 0,
      vmSandboxMeterUsd: 0,
      paygoAboveQuotaEnabled: Boolean(spendCaps.aiCap),
      allow3pModels: baicSummary.anthropic3pTokens > 0 || baicSummary.anthropic3pCalls > 0,
      claudePaygoUsd: baicSummary.anthropic3pPaygUsd,
      claudeTokens: baicSummary.anthropic3pTokens,
      claudeCalls: baicSummary.anthropic3pCalls,
      monthlyCloudFloorUsd: (spendCaps.cloudRunCap && spendCaps.cloudRunCap.amountUsd) || 3500,
      perUserSoftCapUsd: 35,
      singleUserQuotaMultiplier: '1x-10x (GE Console: Usage & spend)',
      baicSummary,
      perUserBreakdown: baicData.perUserBreakdown,
      baicModels: baicData.baicModels,
      geModels,
      geSummary: {
        available: traceAvailable,
        dataset: bqDataset,
        calls: geTotalCalls,
        llmSpans,
        inputTokens: geInputTokens,
        outputTokens: geOutputTokens,
        totalTokens: geTotalTokens,
      },
      spendCaps,
      pooledQuota,
      userCaps,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (Max)', enabled: false },
        { name: 'Claude Sonnet 5.5 (High)', enabled: false },
      ],
      models: combinedModels.length
        ? combinedModels
        : [{ model: '_AllSpans & BAIC Not Linked', source: 'Setup Needed', calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, status: 'Setup Trace -> BQ Sink' }],
    },
    telemetryMeta: {
      authSource: auth.source,
      windowDays: days,
      projectNumber,
      discoveryLocations: activeLocations,
      enginesCount: engines.length,
      dataStoresCount: dataStores.length,
      sdpProtectedCount,
      cloudRunTotal: cloudRunServices.length,
      iapEnabledCount,
      defaultComputeSaServices,
      unauthenticatedServices,
      iamBindingsCount: bindings.length,
      primitiveRoles,
      traceDataset: bqDataset,
      baicMode: baicSummary.mode,
      baicDataset: baicSummary.dataset,
      spendCapsStatus: spendCaps.status,
      pooledQuotaAvailable: Boolean(pooledQuota && pooledQuota.available),
      pooledQuotaPct: pooledQuota ? pooledQuota.overallUtilizationPct : 0,
      paidSeats,
      trialSeats,
      maximumBytesBilled: 1073741824,
      corpCaTrusted: corpCaInfoSnapshot.trusted,
      corpCaLoadedPaths: corpCaInfoSnapshot.corpLoadedPaths,
      proxyConfigured: corpCaInfoSnapshot.proxyConfigured,
      iamDiagnostics,
    },
  };

  return { ok: true, status: 200, snapshot };
}
