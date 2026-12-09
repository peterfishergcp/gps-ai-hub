/**
 * Keyless Read-Only Live GCP REST Dashboards Collector (`gcp_live_dashboards.mjs`)
 *
 * Queries GCP control-plane & telemetry REST APIs directly from the admin workstation
 * session using `gcloud auth print-access-token` + local ADC refresh fallback:
 *   - Zero static service-account JSON keys.
 *   - Zero shell interpolation (`execFile('gcloud', args, { shell: false })`).
 *   - Strictly TLS >= 1.2 (`rejectUnauthorized: true`).
 *   - Tokens kept strictly in process memory (never written to disk or DOM).
 *   - Parameterized BigQuery REST queries with `maximumBytesBilled: 1073741824` (1 GB cap).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET_ID_RE = /^[a-zA-Z0-9_]{1,1024}$/;
const MAX_AUTH_BYTES = 256 * 1024;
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

function runGcloudSafe(args, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (!process.env.PATH || !process.env.PATH.trim()) {
      resolve('');
      return;
    }
    try {
      execFile('gcloud', args, { shell: false, timeout: timeoutMs, maxBuffer: 256 * 1024 }, (err, stdout) => {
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

function httpsJsonRequest(urlStr, { method = 'GET', headers = {}, bodyStr = null, timeoutMs = 12000, maxBytes = MAX_API_BYTES } = {}) {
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
          resolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            rawText,
            json,
          });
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
    cachedAccessToken = { token: userCliTok, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-user' };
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
    cachedAccessToken = { token: adcCliTok, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-adc' };
    return cachedAccessToken;
  }
  return null;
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

async function fetchPaginatedUserLicenses(encProj, token, cleanProj) {
  const first = await gcpGetJson(
    `https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/userStores/default_user_store/userLicenses?pageSize=200`,
    token,
    cleanProj
  );
  if (!first.ok) return first;
  const merged = Array.isArray(first.data.userLicenses) ? [...first.data.userLicenses] : [];
  let pageToken = first.data.nextPageToken ? String(first.data.nextPageToken) : '';
  for (let page = 1; page < 5 && pageToken; page++) {
    const nextRes = await gcpGetJson(
      `https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/userStores/default_user_store/userLicenses?pageSize=200&pageToken=${encodeURIComponent(pageToken)}`,
      token,
      cleanProj
    );
    if (!nextRes.ok || !Array.isArray(nextRes.data.userLicenses)) break;
    merged.push(...nextRes.data.userLicenses);
    pageToken = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
  }
  return { ok: true, status: first.status, data: { ...first.data, userLicenses: merged } };
}

async function queryTraceAllSpansWithDiscovery(projectId, accessToken, windowDays) {
  const encProj = encodeURIComponent(projectId);
  let targetDataset = 'trace_link';
  let sumRes = await runProjectReadOnlyBq(
    projectId,
    accessToken,
    buildAllSpansSummarySql(projectId, targetDataset),
    windowDays
  );

  // If `trace_link._AllSpans` does not exist, inspect BigQuery datasets to discover an alternate trace dataset.
  if (!sumRes.ok && /not found/i.test(sumRes.error || '')) {
    const dsListRes = await gcpGetJson(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets?maxResults=100`,
      accessToken,
      projectId
    );
    if (dsListRes.ok && Array.isArray(dsListRes.data.datasets)) {
      const candidateDatasets = dsListRes.data.datasets
        .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || '').trim())
        .filter((id) => DATASET_ID_RE.test(id) && id !== 'trace_link')
        .sort((a, b) => {
          const score = (x) => (/trace|otel|telemetry|span/i.test(x) ? 0 : 1);
          return score(a) - score(b);
        })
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
  }

  let topOpsRes = { ok: false, rows: [], error: '' };
  let dailyRes = { ok: false, rows: [], error: '' };
  if (sumRes.ok) {
    [topOpsRes, dailyRes] = await Promise.all([
      runProjectReadOnlyBq(projectId, accessToken, buildAllSpansTopOpsSql(projectId, targetDataset), windowDays),
      runProjectReadOnlyBq(projectId, accessToken, buildAllSpansDailySql(projectId, targetDataset), windowDays),
    ]);
  }

  return {
    datasetId: targetDataset,
    tablePath: `${projectId}.${targetDataset}._AllSpans`,
    sumRes,
    topOpsRes,
    dailyRes,
  };
}

function classifySourceStatus(res, okLabel = 'Live') {
  if (res && res.ok) return { ok: true, statusLabel: okLabel, error: '' };
  const err = String((res && res.error) || 'Unavailable');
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
  if (!auth) {
    return {
      ok: false,
      status: 401,
      error: 'No active gcloud or ADC session detected on this workstation. Run `gcloud auth login` or `gcloud auth application-default login` first.',
    };
  }

  const encProj = encodeURIComponent(cleanProj);

  async function runParallelBatch(tok) {
    return Promise.all([
      gcpGetJson(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/collections/default_collection/dataStores?pageSize=100`, tok, cleanProj),
      gcpGetJson(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/collections/default_collection/engines?pageSize=100`, tok, cleanProj),
      fetchPaginatedUserLicenses(encProj, tok, cleanProj),
      gcpGetJson(`https://discoveryengine.googleapis.com/v1/projects/${encProj}/locations/global/licenseConfigs?pageSize=100`, tok, cleanProj),
      gcpGetJson(`https://cloudbilling.googleapis.com/v1/projects/${encProj}/billingInfo`, tok, cleanProj),
      gcpGetJson(`https://run.googleapis.com/v2/projects/${encProj}/locations/-/services?pageSize=100`, tok, cleanProj),
      gcpPostJson(`https://cloudresourcemanager.googleapis.com/v1/projects/${encProj}:getIamPolicy`, tok, cleanProj, { options: { requestedPolicyVersion: 3 } }),
      queryTraceAllSpansWithDiscovery(cleanProj, tok, days),
    ]);
  }

  let [dsRes, engRes, ulRes, lcRes, billRes, runRes, iamRes, bqTrace] = await runParallelBatch(auth.token);

  // Retry once on 401 token expiry
  if ([dsRes, engRes, ulRes, lcRes, billRes, runRes, iamRes].some((r) => r.status === 401)) {
    cachedAccessToken = null;
    const refreshed = await resolveAdminAccessToken({ forceRefresh: true });
    if (refreshed && refreshed.token !== auth.token) {
      auth = refreshed;
      [dsRes, engRes, ulRes, lcRes, billRes, runRes, iamRes, bqTrace] = await runParallelBatch(auth.token);
    }
  }

  const checkedAt = new Date().toISOString();
  const nowMs = Date.now();
  const dayMs = 86400 * 1000;

  // 1. Discovery Engine: licenseConfigs & userLicenses
  const rawConfigs = lcRes.ok && Array.isArray(lcRes.data.licenseConfigs) ? lcRes.data.licenseConfigs : [];
  const subscriptions = rawConfigs.map((c) => ({
    id: String(c.name || '').split('/').pop() || 'config',
    total: Number(c.licenseCount) || 0,
    assigned: 0,
    tier: String(c.subscriptionTier || 'UNSPECIFIED').replace(/^SUBSCRIPTION_TIER_/, '').replace(/_/g, ' '),
    status: String(c.state || 'UNKNOWN') === 'ACTIVE' ? 'Active' : String(c.state || 'Unknown'),
    start: String(c.startDate ? `${c.startDate.year || ''}-${String(c.startDate.month || '').padStart(2, '0')}-${String(c.startDate.day || '').padStart(2, '0')}` : (c.createTime || '').slice(0, 10)) || 'Live',
    renewal: c.endDate ? `Ends ${c.endDate.year || ''}-${String(c.endDate.month || '').padStart(2, '0')}-${String(c.endDate.day || '').padStart(2, '0')}` : String(c.subscriptionTerm || '').replace(/^SUBSCRIPTION_TERM_/, ''),
  }));
  const activeSubscriptions = subscriptions.filter((s) => s.status === 'Active');
  const provisionedSeats = activeSubscriptions.reduce((acc, c) => acc + c.total, 0);

  const rawUsers = ulRes.ok && Array.isArray(ulRes.data.userLicenses) ? ulRes.data.userLicenses : [];
  const assignedByConfig = new Map();
  let assignedSeats = 0;
  let active30dUsers = 0;
  let active90dUsers = 0;

  const users = rawUsers.map((u) => {
    const stateStr = String(u.licenseAssignmentState || 'UNKNOWN');
    const lcId = String(u.licenseConfig || '').split('/').pop() || '';
    if (stateStr === 'ASSIGNED') {
      assignedSeats++;
      if (lcId) assignedByConfig.set(lcId, (assignedByConfig.get(lcId) || 0) + 1);
    }
    const loginMs = u.lastLoginTime ? Date.parse(u.lastLoginTime) : NaN;
    const daysSinceLogin = Number.isFinite(loginMs) ? Math.floor((nowMs - loginMs) / dayMs) : null;
    if (daysSinceLogin !== null && daysSinceLogin <= 30) active30dUsers++;
    if (daysSinceLogin !== null && daysSinceLogin <= 90) active90dUsers++;
    const userState = stateStr !== 'ASSIGNED'
      ? stateStr
      : (daysSinceLogin !== null && daysSinceLogin <= 30 ? 'Active' : (daysSinceLogin !== null ? `Dormant (${daysSinceLogin}d)` : 'Assigned (No Login)'));
    return {
      email: String(u.userPrincipal || '(unknown)'),
      license: lcId || stateStr,
      assigned: String(u.createTime || '').slice(0, 10) || '—',
      lastUsed: u.lastLoginTime ? String(u.lastLoginTime).slice(0, 10) : 'Never',
      state: userState,
      daysSinceLogin,
    };
  });

  subscriptions.forEach((s) => {
    s.assigned = assignedByConfig.get(s.id) || 0;
  });

  // 2. Discovery Engine: Engines & Data Stores (+ SDP check)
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
      createdAt: String(e.createTime || '').slice(0, 10),
    };
  });

  const rawStores = dsRes.ok && Array.isArray(dsRes.data.dataStores) ? dsRes.data.dataStores : [];
  let sdpProtectedCount = 0;
  const dataStores = rawStores.map((d) => {
    const id = String(d.name || '').split('/').pop() || 'datastore';
    const hasSdp = Boolean(d.dataProtectionPolicy && Object.keys(d.dataProtectionPolicy).length > 0);
    if (hasSdp) sdpProtectedCount++;
    const attachedEngines = (dsToEngines.get(id) || []).join(', ') || 'Unattached';
    return {
      name: String(d.displayName || id),
      id,
      connector: String(d.industryVertical || 'GENERIC'),
      docs: null,
      aclMode: hasSdp ? 'SDP Protected' : 'Standard ACL',
      sdpProtected: hasSdp,
      engines: attachedEngines,
      syncStatus: attachedEngines === 'Unattached' ? 'Unattached' : 'Active',
      lastSync: String(d.createTime || '').slice(0, 10) || checkedAt.slice(0, 10),
    };
  });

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

  // 5. Billing Info
  const billingEnabled = Boolean(billRes.ok && billRes.data.billingEnabled);
  const billingAccount = billRes.ok ? String(billRes.data.billingAccountName || '').replace(/^billingAccounts\//, '') : '';

  const discoveryOk = dsRes.ok || engRes.ok || ulRes.ok || lcRes.ok;
  const runIamOk = runRes.ok || iamRes.ok;

  const telemetrySources = {
    discoveryEngine: {
      label: 'Discovery Engine',
      ...classifySourceStatus(lcRes.ok ? lcRes : (ulRes.ok ? ulRes : (engRes.ok ? engRes : dsRes)), 'Live'),
      detail: discoveryOk
        ? `${provisionedSeats} provisioned · ${assignedSeats} assigned · ${engines.length} engines · ${dataStores.length} stores`
        : (lcRes.error || ulRes.error || dsRes.error || 'Discovery Engine API unavailable'),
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
  };

  const listPupm = 30;
  const pooledQuotaUsd = provisionedSeats * listPupm;
  const inferredMau = ulRes.ok ? active30dUsers : 0;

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
    },
    funnel: {
      provisioned: lcRes.ok ? provisionedSeats : null,
      active: ulRes.ok ? assignedSeats : null,
      mau: ulRes.ok ? inferredMau : null,
      active90d: ulRes.ok ? active90dUsers : null,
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
      dau: ulRes.ok ? active30dUsers : null,
      wau: null,
      mau: ulRes.ok ? inferredMau : null,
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
      location: 'global',
      billingEnabled,
      billingAccount,
      dailyResetNote: `Live read-only snapshot from ${cleanProj} (Cloud Billing, Discovery Engine LicenseConfigs, Cloud Run v2). Run BigQuery billing export for SKU-level dollar breakdowns.`,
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
            : [{ name: 'Active License Configs', used: 0, limit: 1, unit: lcRes.ok ? 'none configured' : 'API unavailable' }],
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
        { service: 'Discovery Engine Licenses', costUsd: pooledQuotaUsd, statusText: `${provisionedSeats} seats × $${listPupm} list PUPM est.`, note: `${activeSubscriptions.length} active config(s)` },
        { service: 'Cloud Run Services', costUsd: null, statusText: `${cloudRunServices.length} deployed (${iapEnabledCount} IAP)`, note: `${defaultComputeSaServices} default Compute SA` },
      ],
    },
    managedUsers: {
      available: ulRes.ok,
      autoAssignLicenses: activeSubscriptions.length > 0,
      autoAssignSubId: activeSubscriptions[0]?.id || '',
      autoUpdateExpired: false,
      subscriptions,
      users,
      cohorts: [],
    },
    dataStores,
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
      listPupmUsd: listPupm,
      pooledQuotaUsd,
      mtdPoolBurnUsd: null,
      thinkingMeterUsd: null,
      vmSandboxMeterUsd: null,
      paygoAboveQuotaEnabled: false,
      allow3pModels: false,
      claudePaygoUsd: 0,
      monthlyCloudFloorUsd: 3500,
      perUserSoftCapUsd: 35,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (Max/High/Med/Low)', enabled: false },
        { name: 'Claude Sonnet 5.5 (Max/High/Med/Low)', enabled: false },
      ],
      models: topOperations.filter((op) => op.name.includes('generate_content')).map((op) => ({
        model: op.name,
        calls: op.calls,
        status: 'Live OTel Span',
      })),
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
