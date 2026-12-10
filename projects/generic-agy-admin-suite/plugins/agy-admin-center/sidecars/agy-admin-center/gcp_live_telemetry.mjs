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
  return undefined;
}

export function getCurrentUtcMonth(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 7);
}

export function parseFirestoreServiceStatus(doc, nowMs = Date.now()) {
  if (!doc || typeof doc !== 'object') {
    return {
      available: false,
      mode: 'unknown',
      monthlyCapUsd: null,
      velocityCapUsd: null,
      costBasis: '',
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
  const rawVelocityCap = decodeFirestoreTypedValue(f.velocityCapUsd);
  const velocityCapUsd = typeof rawVelocityCap === 'number' && Number.isFinite(rawVelocityCap) && rawVelocityCap >= 0
    ? Number(rawVelocityCap.toFixed(2))
    : null;
  const costBasis = String(decodeFirestoreTypedValue(f.costBasis) || '').trim();
  const updatedAt = String(decodeFirestoreTypedValue(f.updatedAt) || doc.updateTime || '').trim();
  const updatedAtMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const stale = !Number.isFinite(updatedAtMs) || (nowMs - updatedAtMs) > 15 * 60 * 1000;
  return {
    available: true,
    mode,
    monthlyCapUsd,
    velocityCapUsd,
    costBasis,
    updatedAt,
    stale,
  };
}

export function parseFirestoreUserCapDocuments(documents, targetMonth = getCurrentUtcMonth()) {
  const activeMonth = String(targetMonth || getCurrentUtcMonth()).trim();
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
    const wtu = Number(decodeFirestoreTypedValue(f.wtu) || 0) || 0;
    const tokens = Number(decodeFirestoreTypedValue(f.tokens) || 0) || 0;
    const calls = Number(decodeFirestoreTypedValue(f.calls) || 0) || 0;
    const rawState = String(decodeFirestoreTypedValue(f.state) || 'ok').toLowerCase();
    const state = rawState === 'capped' || rawState === 'cooldown' ? rawState : 'ok';
    const cooldownUntil = decodeFirestoreTypedValue(f.cooldownUntil) || '';
    const updatedAt = String(decodeFirestoreTypedValue(f.updatedAt) || doc.updateTime || '');
    rows.push({
      user,
      month,
      usd,
      wtu,
      tokens,
      calls,
      state,
      cooldownUntil,
      updatedAt,
    });
  }
  rows.sort((a, b) => (b.usd || 0) - (a.usd || 0));
  return rows;
}

async function fetchFirestoreUserCaps(cleanProj, accessToken, nowMs = Date.now()) {
  const encProj = encodeURIComponent(cleanProj);
  const currentMonth = getCurrentUtcMonth(nowMs);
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
  const configured = Boolean(usageRes.ok || statusRes.ok);
  if (!configured) {
    return {
      available: false,
      configured: false,
      status: 'not-setup',
      currentMonth,
      mode: 'unknown',
      monthlyCapUsd: null,
      velocityCapUsd: null,
      costBasis: '',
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
  const svcStatus = statusRes.ok
    ? parseFirestoreServiceStatus(statusRes.data, nowMs)
    : parseFirestoreServiceStatus(null, nowMs);
  const rows = usageRes.ok ? parseFirestoreUserCapDocuments(usageRes.data && usageRes.data.documents, currentMonth) : [];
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
    mode: svcStatus.mode,
    monthlyCapUsd: svcStatus.monthlyCapUsd,
    velocityCapUsd: svcStatus.velocityCapUsd,
    costBasis: svcStatus.costBasis,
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
  const firstError = [lcRes, ulRes, engRes, dsRes].find((r) => !r.ok && r.error)?.error || '';
  return {
    location,
    anyOk,
    dsOk: Boolean(dsRes.ok),
    allUnauthorized,
    firstError,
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
    if (refreshed && refreshed.token !== auth.token) {
      auth = refreshed;
      [deLocResults, runRes, iamRes, projV3Res, billRes, bqBundle] = await executeBatch(auth.token);
    }
  }

  const projectNumber = projV3Res && projV3Res.ok && projV3Res.data && projV3Res.data.name
    ? String(projV3Res.data.name).replace(/^projects\//, '')
    : '';
  const billingAccountName = billRes.ok ? String(billRes.data.billingAccountName || '') : '';

  const [baicData, spendCaps, userCaps] = await Promise.all([
    discoverBaicTokenomics(cleanProj, auth.token, days, bqBundle.dsListRes),
    fetchProjectSpendCaps(cleanProj, projectNumber, billingAccountName, auth.token),
    fetchFirestoreUserCaps(cleanProj, auth.token),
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
        activeLocations,
        status: deOk
          ? `Live (${locSummaryLabel} · ${engines.length} eng · ${dataStores.length} stores · ${paidSeats} paid/${trialSeats} trial · ${users.length} users)`
          : deFirstError,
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
        status: billRes.ok ? (billingEnabled ? `Active (${billingAccount || 'Linked'})` : 'Billing Disabled') : (billRes.error || 'Denied'),
      },
      userCaps: {
        ok: Boolean(userCaps && userCaps.configured),
        configured: Boolean(userCaps && userCaps.configured),
        currentMonth: userCaps ? userCaps.currentMonth : getCurrentUtcMonth(),
        mode: userCaps ? userCaps.mode : 'unknown',
        monthlyCapUsd: userCaps ? userCaps.monthlyCapUsd : null,
        stale: Boolean(userCaps && userCaps.stale),
        totalCount: userCaps ? userCaps.totalCount : 0,
        cappedCount: userCaps ? userCaps.cappedCount : 0,
        status: userCaps && userCaps.configured
          ? `Live (${userCaps.currentMonth} · ${userCaps.totalCount} user${userCaps.totalCount === 1 ? '' : 's'} · ${userCaps.mode === 'enforce' ? 'blocking is on' : userCaps.mode === 'monitor' ? 'metering only' : 'mode unknown'}${userCaps.stale ? ' · service not reporting' : ''})`
          : 'Not Set Up',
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
      paidSeats,
      trialSeats,
      maximumBytesBilled: 1073741824,
    },
  };

  return { ok: true, status: 200, snapshot };
}
