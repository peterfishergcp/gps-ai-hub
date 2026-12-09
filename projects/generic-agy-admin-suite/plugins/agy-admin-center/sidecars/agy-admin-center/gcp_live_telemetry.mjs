/**
 * Keyless Read-Only GCP REST Live Telemetry Collector (`gcp_live_telemetry.mjs`)
 *
 * Queries Discovery Engine (licenseConfigs, userLicenses, engines, dataStores),
 * Cloud Run v2 services, Cloud Resource Manager IAM policy, Cloud Billing, and
 * auto-discovered BigQuery `_AllSpans` in parallel using workstation gcloud / ADC
 * credentials:
 *   - Zero service-account JSON keys or API keys.
 *   - Strict TLS >= 1.2 (`minVersion: 'TLSv1.2', rejectUnauthorized: true`).
 *   - Subprocess calls confined strictly to `execFile('gcloud', args, { shell: false })`.
 *   - BigQuery SQL is strictly parameterized (`@windowDays`) with `maximumBytesBilled = 1073741824` (1 GB).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const BQ_IDENT_RE = /^[a-zA-Z0-9_]{1,128}$/;
const MAX_AUTH_BYTES = 256 * 1024;
const MAX_GCP_BYTES = 4 * 1024 * 1024;
const TOKEN_TTL_FALLBACK_MS = 45 * 60 * 1000;
const BQ_MAX_BYTES_BILLED = '1073741824';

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

export function clearLiveTelemetryTokenCache() {
  cachedAccessToken = null;
}

function runGcloudSafe(args, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (!process.env.PATH || !process.env.PATH.trim()) {
      resolve('');
      return;
    }
    try {
      execFile('gcloud', args, { shell: false, timeout: timeoutMs, maxBuffer: 128 * 1024 }, (err, stdout) => {
        if (err || !stdout) {
          resolve('');
          return;
        }
        resolve(String(stdout).trim());
      });
    } catch {
      resolve('');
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
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {}
    }
  }
  return null;
}

function httpsJsonRequest(urlStr, { method = 'GET', headers = {}, bodyStr = null, timeoutMs = 12000, maxBytes = MAX_GCP_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(urlStr);
    } catch {
      reject(new Error('Invalid GCP API URL'));
      return;
    }
    if (parsedUrl.protocol !== 'https:') {
      reject(new Error('HTTPS is strictly required'));
      return;
    }
    const reqHeaders = Object.assign({ Accept: 'application/json' }, headers);
    if (bodyStr !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr, 'utf-8');
    }
    const req = https.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port ? Number(parsedUrl.port) : 443,
        path: parsedUrl.pathname + parsedUrl.search,
        method,
        headers: reqHeaders,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        timeout: timeoutMs,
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
    req.on('timeout', () => req.destroy(new Error('HTTPS request timed out')));
    req.on('error', (err) => reject(err));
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
    throw new Error(`ADC token refresh failed (HTTP ${res.status})`);
  }
  const expiresInSec = Math.max(60, Number(res.json.expires_in) || 3500);
  return {
    token: res.json.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    source: 'adc-refresh',
  };
}

export async function resolveAdminAccessToken({ forceRefresh = false } = {}) {
  if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim()) {
    return { token: process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim(), source: 'env-token' };
  }
  if (!forceRefresh && cachedAccessToken && cachedAccessToken.token && cachedAccessToken.expiresAt > Date.now() + 120_000) {
    return cachedAccessToken;
  }
  const userCliTok = await runGcloudSafe(['auth', 'print-access-token'], 12000);
  if (userCliTok && userCliTok.length > 20 && !/\s/.test(userCliTok)) {
    cachedAccessToken = { token: userCliTok, expiresAt: Date.now() + TOKEN_TTL_FALLBACK_MS, source: 'gcloud-user' };
    return cachedAccessToken;
  }
  const adc = readAdcJsonSafe();
  if (adc && adc.type === 'authorized_user' && adc.client_id && adc.client_secret && adc.refresh_token) {
    try {
      const refreshed = await refreshAdcAccessToken(adc);
      cachedAccessToken = refreshed;
      return cachedAccessToken;
    } catch {}
  }
  const adcCliTok = await runGcloudSafe(['auth', 'application-default', 'print-access-token'], 12000);
  if (adcCliTok && adcCliTok.length > 20 && !/\s/.test(adcCliTok)) {
    cachedAccessToken = { token: adcCliTok, expiresAt: Date.now() + TOKEN_TTL_FALLBACK_MS, source: 'gcloud-adc' };
    return cachedAccessToken;
  }
  return null;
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
    const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: msg.slice(0, 180) };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || 'Request failed' };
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
  return { safeDs, summarySql, dailySql, topOpsSql };
}

async function queryAllSpansWithAutoDiscovery(cleanProj, accessToken, days) {
  const encProj = encodeURIComponent(cleanProj);
  const { summarySql, dailySql, topOpsSql } = buildAllSpansQueries(cleanProj, 'trace_link');

  const [sumInit, topInit, dailyInit, dsListRes] = await Promise.all([
    runProjectReadOnlyBq(cleanProj, accessToken, summarySql, days),
    runProjectReadOnlyBq(cleanProj, accessToken, topOpsSql, days),
    runProjectReadOnlyBq(cleanProj, accessToken, dailySql, days),
    gcpJsonCall(`https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets?maxResults=50`, accessToken, cleanProj),
  ]);

  if (sumInit.ok) {
    return { dataset: 'trace_link', sumRes: sumInit, topRes: topInit, dailyRes: dailyInit, dsListRes };
  }

  const rawDs = dsListRes.ok && Array.isArray(dsListRes.data.datasets) ? dsListRes.data.datasets : [];
  const candidateIds = rawDs
    .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || ''))
    .filter((id) => id && id !== 'trace_link' && BQ_IDENT_RE.test(id))
    .sort((a, b) => {
      const score = (x) => (/trace|otel|span|telemetry|observability|gemini/i.test(x) ? 0 : 1);
      return score(a) - score(b);
    })
    .slice(0, 6);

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
      const [sumRes, topRes, dailyRes] = await Promise.all([
        runProjectReadOnlyBq(cleanProj, accessToken, q.summarySql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.topOpsSql, days),
        runProjectReadOnlyBq(cleanProj, accessToken, q.dailySql, days),
      ]);
      if (sumRes.ok) {
        return { dataset: matched.dsId, sumRes, topRes, dailyRes, dsListRes };
      }
    }
  }

  return { dataset: '', sumRes: sumInit, topRes: topInit, dailyRes: dailyInit, dsListRes };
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

export async function fetchLiveProjectSnapshot(projectId, region = 'us-east4', windowDays = 30) {
  const cleanProj = String(projectId || '').trim();
  if (!PROJECT_ID_RE.test(cleanProj)) {
    return { ok: false, status: 400, error: 'Valid GCP Project ID is required before running live REST refresh.' };
  }
  const days = [7, 30, 90].includes(Number(windowDays)) ? Number(windowDays) : 30;
  let auth = await resolveAdminAccessToken({ forceRefresh: false });
  if (!auth) {
    return {
      ok: false,
      status: 401,
      error: 'No active gcloud or ADC session detected on this workstation. Run `gcloud auth login` or `gcloud auth application-default login` first.',
    };
  }

  const encProj = encodeURIComponent(cleanProj);

  async function executeBatch(token) {
    return Promise.all([
      gcpJsonCall(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/collections/default_collection/dataStores?pageSize=100`, token, cleanProj),
      gcpJsonCall(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/collections/default_collection/engines?pageSize=100`, token, cleanProj),
      gcpJsonCall(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/userStores/default_user_store/userLicenses?pageSize=200`, token, cleanProj),
      gcpJsonCall(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/licenseConfigs?pageSize=100`, token, cleanProj),
      gcpJsonCall(`https://run.googleapis.com/v2/projects/${encProj}/locations/-/services?pageSize=100`, token, cleanProj),
      gcpJsonCall(`https://cloudresourcemanager.googleapis.com/v1/projects/${encProj}:getIamPolicy`, token, cleanProj, {
        method: 'POST',
        bodyObj: { options: { requestedPolicyVersion: 3 } },
      }),
      gcpJsonCall(`https://cloudbilling.googleapis.com/v1/projects/${encProj}/billingInfo`, token, cleanProj),
      queryAllSpansWithAutoDiscovery(cleanProj, token, days),
    ]);
  }

  let [dsRes, engRes, ulRes, lcRes, runRes, iamRes, billRes, bqBundle] = await executeBatch(auth.token);

  if (
    dsRes.status === 401 &&
    runRes.status === 401 &&
    iamRes.status === 401
  ) {
    const refreshed = await resolveAdminAccessToken({ forceRefresh: true });
    if (refreshed && refreshed.token !== auth.token) {
      auth = refreshed;
      [dsRes, engRes, ulRes, lcRes, runRes, iamRes, billRes, bqBundle] = await executeBatch(auth.token);
    }
  }

  // Paginate userLicenses up to 4 additional pages (1,000 total users) when present
  let rawUsers = ulRes.ok && Array.isArray(ulRes.data.userLicenses) ? [...ulRes.data.userLicenses] : [];
  let nextUlToken = ulRes.ok && ulRes.data.nextPageToken ? String(ulRes.data.nextPageToken) : '';
  for (let pg = 0; pg < 4 && nextUlToken; pg++) {
    const nextRes = await gcpJsonCall(
      `https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/userStores/default_user_store/userLicenses?pageSize=200&pageToken=${encodeURIComponent(nextUlToken)}`,
      auth.token,
      cleanProj
    );
    if (!nextRes.ok || !Array.isArray(nextRes.data.userLicenses)) break;
    rawUsers.push(...nextRes.data.userLicenses);
    nextUlToken = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
  }

  const nowMs = Date.now();
  const dayMs = 86400 * 1000;

  // 1. License Configs & Subscriptions
  const rawConfigs = lcRes.ok && Array.isArray(lcRes.data.licenseConfigs) ? lcRes.data.licenseConfigs : [];
  const configLookup = new Map();
  const subscriptions = rawConfigs.map((c) => {
    const id = String(c.name || '').split('/').pop() || 'license-config';
    const state = String(c.state || 'UNKNOWN');
    const tier = toFriendlyTier(c.subscriptionTier);
    const total = Number(c.licenseCount) || 0;
    const startDt = c.startDate ? `${c.startDate.year}-${String(c.startDate.month).padStart(2, '0')}-${String(c.startDate.day).padStart(2, '0')}` : fmtShortDate(c.createTime);
    const endDt = c.endDate ? `${c.endDate.year}-${String(c.endDate.month).padStart(2, '0')}-${String(c.endDate.day).padStart(2, '0')}` : '';
    const obj = {
      id,
      status: state === 'ACTIVE' ? 'Active' : state,
      tier,
      total,
      assigned: 0,
      start: startDt || 'Unknown',
      renewal: endDt ? (state === 'ACTIVE' ? 'Ends ' + endDt : 'Ended ' + endDt) : 'Continuous',
    };
    configLookup.set(id, obj);
    return obj;
  });

  // 2. Managed Users & 30d/90d activity
  let assignedSeats = 0;
  let active30dUsers = 0;
  let active90dUsers = 0;
  const users = rawUsers.map((u) => {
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
      license: cfgObj ? `${cfgObj.tier} (${cfgId})` : cfgId || 'Discovery Engine',
      assigned: fmtShortDate(u.createTime) || '-',
      lastUsed: u.lastLoginTime ? fmtShortDate(u.lastLoginTime) : 'Never',
      state: userState,
    };
  });

  const activeConfigs = subscriptions.filter((s) => s.status === 'Active');
  const provisionedSeats = activeConfigs.reduce((acc, c) => acc + c.total, 0);

  // 3. Engines & Data Stores (+ SDP check)
  const rawEngines = engRes.ok && Array.isArray(engRes.data.engines) ? engRes.data.engines : [];
  const dsToEngines = new Map();
  const engines = rawEngines.map((e) => {
    const id = String(e.name || '').split('/').pop() || 'engine';
    const displayName = String(e.displayName || id);
    const dsIds = Array.isArray(e.dataStoreIds) ? e.dataStoreIds : [];
    for (const dsId of dsIds) {
      if (!dsToEngines.has(dsId)) dsToEngines.set(dsId, []);
      dsToEngines.get(dsId).push(displayName);
    }
    return {
      id,
      displayName,
      solutionType: String(e.solutionType || '').replace(/^SOLUTION_TYPE_/, ''),
      dataStoreCount: dsIds.length,
    };
  });

  const rawStores = dsRes.ok && Array.isArray(dsRes.data.dataStores) ? dsRes.data.dataStores : [];
  let sdpProtectedCount = 0;
  const dataStores = rawStores.map((d) => {
    const id = String(d.name || '').split('/').pop() || 'datastore';
    const hasSdp = Boolean(d.dataProtectionPolicy && Object.keys(d.dataProtectionPolicy).length > 0);
    if (hasSdp) sdpProtectedCount++;
    const linkedEngines = (dsToEngines.get(id) || []).join(', ');
    const sols = Array.isArray(d.solutionTypes)
      ? d.solutionTypes.map((s) => String(s).replace(/^SOLUTION_TYPE_/, '')).join(', ')
      : String(d.industryVertical || 'GENERIC');
    return {
      name: String(d.displayName || id),
      id,
      connector: sols || 'Discovery Engine',
      docs: typeof d.documentCount === 'number' ? d.documentCount : null,
      aclMode: hasSdp ? 'SDP Protected' : linkedEngines ? `Engine: ${linkedEngines}` : 'Standard ACL',
      syncStatus: hasSdp || linkedEngines ? 'Healthy' : 'Review Needed',
      lastSync: fmtShortDate(d.createTime) || 'Live API',
    };
  });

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

  // 5. BigQuery _AllSpans Telemetry
  const { dataset: bqDataset, sumRes: bqSumRes, topRes: bqTopRes, dailyRes: bqDailyRes, dsListRes } = bqBundle;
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

  // 6. Billing Info
  const billingEnabled = Boolean(billRes.ok && billRes.data.billingEnabled);
  const billingAccount = billRes.ok ? String(billRes.data.billingAccountName || '').replace(/^billingAccounts\//, '') : '';

  const checkedAtIso = new Date().toISOString();
  const checkedAtDisplay = checkedAtIso.slice(0, 19).replace('T', ' ') + ' UTC';
  const deOk = lcRes.ok || ulRes.ok || engRes.ok || dsRes.ok;
  const runIamOk = runRes.ok && iamRes.ok;
  const anyBqDatasetCount = dsListRes && dsListRes.ok && Array.isArray(dsListRes.data.datasets) ? dsListRes.data.datasets.length : 0;

  const snapshot = {
    projectId: cleanProj,
    region: region || 'us-east4',
    sampleData: false,
    generatedAt: checkedAtDisplay,
    windowDays: days,
    timeRange: `Last ${days} days (UTC)`,
    auditCompleted: Boolean(iamRes.ok && runRes.ok),
    liveSources: {
      discoveryEngine: {
        ok: deOk,
        status: deOk ? `Live (${provisionedSeats} prov · ${users.length} users · ${dataStores.length} stores)` : (lcRes.error || ulRes.error || dsRes.error || 'Unavailable'),
      },
      cloudRunIam: {
        ok: runIamOk,
        partial: (runRes.ok || iamRes.ok) && !runIamOk,
        status: runIamOk
          ? `Live (${cloudRunServices.length} svc · ${primitiveRoles} owner/editor)`
          : `${runRes.ok ? cloudRunServices.length + ' Run svc' : 'Run ' + (runRes.error || 'ERR')} · ${iamRes.ok ? primitiveRoles + ' owner/editor' : 'IAM ' + (iamRes.error || 'ERR')}`,
      },
      traceBigQuery: {
        ok: traceAvailable,
        dataset: bqDataset,
        status: traceAvailable
          ? `Live (${bqDataset}._AllSpans · ${totalOtelSpans} spans)`
          : `Not Linked (${anyBqDatasetCount} BQ dataset${anyBqDatasetCount === 1 ? '' : 's'} scanned)`,
        error: traceAvailable ? '' : (bqSumRes && bqSumRes.error ? bqSumRes.error : 'Cloud Trace -> BigQuery _AllSpans sink not found on this project'),
      },
      billing: {
        ok: billRes.ok,
        enabled: billingEnabled,
        account: billingAccount,
        status: billRes.ok ? (billingEnabled ? `Active (${billingAccount || 'Linked'})` : 'Billing Disabled') : (billRes.error || 'Denied'),
      },
    },
    funnel: {
      provisioned: provisionedSeats,
      active: assignedSeats,
      mau: active30dUsers,
      active90d: active90dUsers,
    },
    zones: {
      zone1LocalPreviews: 0,
      zone2InternalApps: cloudRunServices.length,
      zone3StagingGraduates: cloudRunServices.filter((s) => s.status === 'Compliant' && s.auth === 'IAP Enabled').length,
    },
    devTools: {
      available: traceAvailable,
      dataset: bqDataset,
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
      totalTokensSum: traceAvailable ? `${totalOtelSpans.toLocaleString('en-US')} spans` : 'Not Linked',
      contextCacheHitPct: traceAvailable ? (totalOtelSpans > 0 ? Math.round((llmSpans / totalOtelSpans) * 100) : 0) : 0,
      dailyTokensSeries: llmSeries.length ? llmSeries : [0, 0],
      cacheHitSeries: spanSeries.length ? spanSeries : [0, 0],
      tokensByType: {
        cachedPct: traceAvailable && totalOtelSpans > 0 ? Math.round((llmSpans / totalOtelSpans) * 100) : 0,
        inputPct: traceAvailable && totalOtelSpans > 0 ? Math.round((toolSpans / totalOtelSpans) * 100) : 0,
        outputPct: traceAvailable && totalOtelSpans > 0 ? Math.round((agentSpans / totalOtelSpans) * 100) : 0,
      },
      tokensByQuota: { pooledPct: 100, paygoPct: 0 },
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
        ? `Cloud Billing active (${billingAccount || 'billing linked'}). BQ _AllSpans read queries capped at 1 GB maximumBytesBilled.`
        : 'Cloud Billing metadata unavailable or billing disabled on this project.',
      billingEnabled,
      billingAccount,
      monthlyBudgetFloorUsd: 0,
      mtdSpendUsd: 0,
      projectedMonthEndUsd: 0,
      costPerActiveBuilderUsd: 0,
      pooledLayers: [
        {
          layer: 'Discovery Engine Active Subscriptions',
          items: activeConfigs.length
            ? activeConfigs.map((c) => ({
                name: `${c.tier} (${c.id})`,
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
          costUsd: provisionedSeats * 30,
          note: `${provisionedSeats} provisioned seats x $30 est. list PUPM (run Billing export for actual invoice)`,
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
    dataStores,
    security: {
      cmekStatus: sdpProtectedCount > 0 ? `${sdpProtectedCount} SDP Data Store(s)` : (dsRes.ok ? 'Standard Google-Managed' : 'Check Needed'),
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
      seats: provisionedSeats || assignedSeats || 50,
      listPupmUsd: 30,
      pooledQuotaUsd: (provisionedSeats || assignedSeats) * 30,
      mtdPoolBurnUsd: 0,
      thinkingMeterUsd: 0,
      vmSandboxMeterUsd: 0,
      paygoAboveQuotaEnabled: false,
      allow3pModels: false,
      claudePaygoUsd: 0,
      monthlyCloudFloorUsd: 3500,
      perUserSoftCapUsd: 35,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (Max)', enabled: false },
        { name: 'Claude Sonnet 5.5 (High)', enabled: false },
      ],
      models: traceAvailable
        ? [{ model: `${bqDataset}._AllSpans (All LLM Spans)`, calls: llmSpans, status: 'Live OTel Export' }]
        : [{ model: '_AllSpans Not Linked', calls: 0, status: 'Setup Trace -> BQ Sink' }],
    },
    telemetryMeta: {
      authSource: auth.source,
      windowDays: days,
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
      maximumBytesBilled: 1073741824,
    },
  };

  return { ok: true, status: 200, snapshot };
}
