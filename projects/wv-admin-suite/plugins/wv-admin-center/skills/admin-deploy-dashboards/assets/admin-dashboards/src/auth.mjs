/**
 * Keyless GCP Access Token & Project Resolver (`src/auth.mjs`)
 *
 * Cloud Run primary path:
 *   - Fetches short-lived OAuth2 access tokens directly from the GCE/Cloud Run
 *     Metadata Server (`http://metadata.google.internal/...`) with header
 *     `Metadata-Flavor: Google`. Zero `gcloud`, zero static SA JSON keys.
 *
 * Local development fallback (only when not running on Cloud Run `K_SERVICE`):
 *   - Supports `GOOGLE_OAUTH_ACCESS_TOKEN` env var or local authorized-user
 *     Application Default Credentials (`application_default_credentials.json`)
 *     refreshed over TLS >= 1.2 against `https://oauth2.googleapis.com/token`.
 *
 * Security invariants:
 *   - Tokens are held strictly in process memory and never written to disk or logs.
 *   - Fixed allowlisted hosts (`metadata.google.internal`, `oauth2.googleapis.com`).
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

export const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const METADATA_HOST = 'metadata.google.internal';
const METADATA_TOKEN_PATH = '/computeMetadata/v1/instance/service-accounts/default/token';
const METADATA_PROJECT_PATH = '/computeMetadata/v1/project/project-id';
const METADATA_IDENTITY_PATH = '/computeMetadata/v1/instance/service-accounts/default/identity';
const MAX_AUTH_BYTES = 256 * 1024;

let cachedAccessToken = null; // { token: string, expiresAt: number, source: string }
let cachedMetadataProject = null; // string | ''

export function clearAuthCache() {
  cachedAccessToken = null;
  cachedMetadataProject = null;
}

function metadataGet(pathname, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: METADATA_HOST,
        port: 80,
        path: pathname,
        method: 'GET',
        headers: {
          'Metadata-Flavor': 'Google',
          Accept: 'application/json, text/plain',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        let overflow = false;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_AUTH_BYTES) {
            overflow = true;
            req.destroy(new Error('Metadata response exceeded maximum byte cap'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (overflow) return;
          const body = Buffer.concat(chunks).toString('utf-8');
          resolve({ status: res.statusCode || 0, body });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Metadata request timed out')));
    req.on('error', (err) => reject(err));
    req.end();
  });
}

function httpsFormPost(hostname, pathname, formBody, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname,
        port: 443,
        path: pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(formBody, 'utf-8'),
          Accept: 'application/json',
        },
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
          if (total > MAX_AUTH_BYTES) {
            overflow = true;
            req.destroy(new Error('OAuth token response exceeded maximum byte cap'));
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
    req.on('timeout', () => req.destroy(new Error('OAuth token refresh timed out')));
    req.on('error', (err) => reject(err));
    req.write(formBody, 'utf-8');
    req.end();
  });
}

function stripBom(str) {
  return typeof str === 'string' ? str.replace(/^\uFEFF/, '') : '';
}

function lstatSafe(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch {
    return null;
  }
}

function getLocalAdcCandidates() {
  const candidates = [];
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()) {
    candidates.push(path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()));
  }
  if (process.env.CLOUDSDK_CONFIG && process.env.CLOUDSDK_CONFIG.trim()) {
    candidates.push(path.join(path.resolve(process.env.CLOUDSDK_CONFIG.trim()), 'application_default_credentials.json'));
  }
  candidates.push(path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json'));
  return candidates;
}

function readLocalAuthorizedUserAdc() {
  for (const cand of getLocalAdcCandidates()) {
    const st = lstatSafe(cand);
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > MAX_AUTH_BYTES) {
      continue;
    }
    try {
      const parsed = JSON.parse(stripBom(fs.readFileSync(cand, 'utf-8')));
      // Strictly accept user ADC refresh credentials for local dev only; never load static SA private keys.
      if (
        parsed &&
        parsed.type === 'authorized_user' &&
        typeof parsed.client_id === 'string' &&
        typeof parsed.client_secret === 'string' &&
        typeof parsed.refresh_token === 'string'
      ) {
        return parsed;
      }
    } catch {
      // Ignore malformed local ADC file
    }
  }
  return null;
}

async function fetchMetadataAccessToken(metadataFetcher = metadataGet) {
  const res = await metadataFetcher(METADATA_TOKEN_PATH, 2500);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Metadata server returned HTTP ${res.status}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    throw new Error('Metadata server returned invalid JSON');
  }
  if (!parsed || typeof parsed.access_token !== 'string' || parsed.access_token.length < 20) {
    throw new Error('Metadata server response missing access_token');
  }
  const expiresInSec = Math.max(60, Number(parsed.expires_in) || 1800);
  return {
    token: parsed.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    source: 'cloud-run-metadata',
  };
}

async function refreshLocalAdcToken(adc, postFn = httpsFormPost) {
  const form = new URLSearchParams({
    client_id: adc.client_id,
    client_secret: adc.client_secret,
    refresh_token: adc.refresh_token,
    grant_type: 'refresh_token',
  }).toString();
  const res = await postFn('oauth2.googleapis.com', '/token', form, 8000);
  if (res.status < 200 || res.status >= 300 || !res.json || typeof res.json.access_token !== 'string') {
    throw new Error(`Local ADC refresh failed (HTTP ${res.status})`);
  }
  const expiresInSec = Math.max(60, Number(res.json.expires_in) || 3500);
  return {
    token: res.json.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    source: 'local-adc-refresh',
  };
}

export async function resolveAccessToken({ forceRefresh = false, metadataFetcher = metadataGet, postFn = httpsFormPost } = {}) {
  const isCloudRun = Boolean(process.env.K_SERVICE);

  if (!forceRefresh && cachedAccessToken && cachedAccessToken.token && cachedAccessToken.expiresAt > Date.now() + 120_000) {
    return cachedAccessToken;
  }

  // 1. Primary path: GCE / Cloud Run Metadata Server (keyless workload identity)
  try {
    const metaTok = await fetchMetadataAccessToken(metadataFetcher);
    cachedAccessToken = metaTok;
    return cachedAccessToken;
  } catch {
    if (isCloudRun) {
      // Fail closed on Cloud Run if metadata server is unreachable
      return null;
    }
  }

  // 2. Local dev fallback only (non-Cloud Run)
  const envTok = (process.env.GOOGLE_OAUTH_ACCESS_TOKEN || '').trim();
  if (envTok && envTok.length > 20 && !/\s/.test(envTok)) {
    return { token: envTok, expiresAt: Date.now() + 15 * 60 * 1000, source: 'local-env-token' };
  }

  const adc = readLocalAuthorizedUserAdc();
  if (adc) {
    try {
      const refreshed = await refreshLocalAdcToken(adc, postFn);
      cachedAccessToken = refreshed;
      return cachedAccessToken;
    } catch {
      return null;
    }
  }

  return null;
}

export async function resolveDefaultProjectId({ metadataFetcher = metadataGet } = {}) {
  const fromEnv = String(process.env.DEFAULT_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '').trim();
  if (PROJECT_ID_RE.test(fromEnv)) {
    return fromEnv;
  }
  if (cachedMetadataProject !== null) {
    return cachedMetadataProject;
  }
  try {
    const res = await metadataFetcher(METADATA_PROJECT_PATH, 2000);
    const candidate = String(res.body || '').trim();
    if (res.status >= 200 && res.status < 300 && PROJECT_ID_RE.test(candidate)) {
      cachedMetadataProject = candidate;
      return cachedMetadataProject;
    }
  } catch {
    // Metadata server unavailable locally
  }
  cachedMetadataProject = '';
  return '';
}

export async function resolveIdentityToken(audience, { metadataFetcher = metadataGet } = {}) {
  const cleanAud = String(audience || '').trim();
  if (!cleanAud || !cleanAud.startsWith('https://') || /\s/.test(cleanAud)) {
    throw new Error('Valid https:// audience is required for OIDC identity token');
  }
  const pathname = `${METADATA_IDENTITY_PATH}?audience=${encodeURIComponent(cleanAud)}&format=full`;
  const res = await metadataFetcher(pathname, 3000);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Metadata identity endpoint returned HTTP ${res.status}`);
  }
  const jwt = String(res.body || '').trim();
  if (!jwt || jwt.split('.').length !== 3 || /\s/.test(jwt)) {
    throw new Error('Metadata identity endpoint returned malformed OIDC token');
  }
  return jwt;
}
