/**
 * Keyless Read-Only Live GCP REST Dashboards Collector (`src/collector.mjs`)
 *
 * Collects live read-only telemetry across:
 *   1. Discovery Engine (`global` + `us`): licenseConfigs, deduplicated userLicenses, engines, dataStores (SDP)
 *   2. Cloud Run v2 + IAP posture & runtime SA hygiene
 *   3. Project IAM (`getIamPolicy` v3): primitive role drift (roles/owner, roles/editor, saAdmin)
 *   4. Cloud Billing + Budgets (`billingInfo`, `billingbudgets`)
 *   5. Cloud Trace `_AllSpans` + BigQuery per-user tokenomics (strictly read-only parameterized SQL, 1 GB cap)
 *   6. Cloud Logging `businessaicode.googleapis.com/inference_response` fallback
 *   7. Firestore `agy-spend-caps` status & current-month user totals
 *
 * Security invariants:
 *   - Allowlisted Google API HTTPS hosts only (TLS >= 1.2, strict cert verification).
 *   - Strict regex validation for project IDs, dataset IDs, billing accounts, and hardcoded table allowlist.
 *   - Parameterized BigQuery Standard SQL (`@windowDays`) with `maximumBytesBilled: 1073741824`.
 *   - Metadata-only logging (no prompts, code or responses; includes each user's email).
 */

import https from 'node:https';
import { PROJECT_ID_RE, clearAuthCache, resolveAccessToken } from './auth.mjs';

export const DATASET_ID_RE = /^[a-zA-Z0-9_]{1,1024}$/;
export const BILLING_ACCOUNT_RE = /^billingAccounts\/[A-Za-z0-9-]+$/;
export const BQ_MAX_BYTES_BILLED = 1073741824;
const MAX_API_BYTES = 4 * 1024 * 1024;
const BAIC_TABLE = 'businessaicode_googleapis_com_inference_response';
const ALLOWED_BQ_TABLES = new Set(['_AllSpans', '_AllLogs', BAIC_TABLE]);

const ALLOWED_GCP_HOSTS = new Set([
  'discoveryengine.googleapis.com',
  'us-discoveryengine.googleapis.com',
  'cloudbilling.googleapis.com',
  'billingbudgets.googleapis.com',
  'run.googleapis.com',
  'cloudresourcemanager.googleapis.com',
  'bigquery.googleapis.com',
  'logging.googleapis.com',
  'firestore.googleapis.com',
  'monitoring.googleapis.com',
]);

export const RATEV2_WTU_WINDOW_SECONDS = 7 * 86400;
export const DEFAULT_BILLING_TIMEZONE = 'America/Los_Angeles';

export const RATEV2_WTU_TIERS = [
  {
    tierId: 'enterprise_plus',
    label: 'Enterprise Plus',
    usageMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_plus_pp_weekly_regional/net_usage',
    limitMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_plus_pp_weekly_regional/limit',
  },
  {
    tierId: 'enterprise_standard',
    label: 'Enterprise Standard',
    usageMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_standard_pp_weekly_regional/net_usage',
    limitMetric: 'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_standard_pp_weekly_regional/limit',
  },
];

const DE_ENDPOINTS = [
  { loc: 'global', host: 'https://discoveryengine.googleapis.com/v1' },
  { loc: 'us', host: 'https://us-discoveryengine.googleapis.com/v1' },
];

const TIER_PREFIX_RE = new RegExp('^' + ['SUBSCRIPTION', 'TIER', ''].join('_'));

export function sanitizeApiError(rawMsg, status = 0) {
  const txt = String(rawMsg || '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!txt) return status ? `HTTP ${status}` : 'Upstream API request failed';
  // Never expose raw SQL statements or bearer tokens in UI-facing status details
  if (/bearer\s+[a-z0-9._-]+/i.test(txt)) return 'Upstream authentication error';
  if (/syntax error|select\s+.*\s+from\s+/i.test(txt)) return 'BigQuery telemetry query unavailable';
  return txt.slice(0, 180);
}

export function httpsJsonRequest(
  urlStr,
  { method = 'GET', headers = {}, bodyStr = null, timeoutMs = 12000, maxBytes = MAX_API_BYTES } = {}
) {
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
    if (!ALLOWED_GCP_HOSTS.has(parsedUrl.hostname)) {
      reject(new Error('Target host is not in the allowlisted GCP API set'));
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

function assertValidBqIdentifiers(projectId, datasetId, tableName) {
  if (!PROJECT_ID_RE.test(projectId)) throw new Error('Invalid BigQuery project identifier');
  if (!DATASET_ID_RE.test(datasetId)) throw new Error('Invalid BigQuery dataset identifier');
  if (!ALLOWED_BQ_TABLES.has(tableName)) throw new Error('Disallowed BigQuery table identifier');
}

export function buildAllSpansSummarySql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllSpans');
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

export function buildAllSpansTopOpsSql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllSpans');
  return (
    `SELECT name, COUNT(*) AS span_count ` +
    `FROM \`${projectId}.${datasetId}._AllSpans\` ` +
    `WHERE start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @windowDays DAY) ` +
    `GROUP BY name ORDER BY span_count DESC LIMIT 12`
  );
}

export function buildAllSpansDailySql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllSpans');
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

export function buildAllSpansModelsSql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllSpans');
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

export function buildBaicUsersSql(projectId, datasetId, tableName = BAIC_TABLE) {
  assertValidBqIdentifiers(projectId, datasetId, tableName);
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

export function buildBaicModelsSql(projectId, datasetId, tableName = BAIC_TABLE) {
  assertValidBqIdentifiers(projectId, datasetId, tableName);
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

export function buildAllLogsBaicUsersSql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllLogs');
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

export function buildAllLogsBaicModelsSql(projectId, datasetId) {
  assertValidBqIdentifiers(projectId, datasetId, '_AllLogs');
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

function stripUserPrefix(raw) {
  const s = String(raw || 'unknown').trim();
  return s.startsWith('user:') ? s.slice(5) : s;
}

export function aggregateBaicLoggingEntries(entries) {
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

function parseBudgetAmountUsd(b) {
  const sp = b && b.amount && b.amount.specifiedAmount;
  if (!sp) return null;
  const units = Number(sp.units || 0);
  const nanos = Number(sp.nanos || 0) / 1e9;
  return Number((units + nanos).toFixed(2));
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

function decodeOptionalNum(fields, keys) {
  for (const k of keys) {
    if (fields && Object.prototype.hasOwnProperty.call(fields, k)) {
      const val = decodeFirestoreValue(fields[k]);
      if (val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))) {
        return Number(val);
      }
    }
  }
  return null;
}

function decodeOptionalStr(fields, keys) {
  for (const k of keys) {
    if (fields && Object.prototype.hasOwnProperty.call(fields, k)) {
      const val = decodeFirestoreValue(fields[k]);
      if (val !== null && val !== undefined && String(val).trim()) {
        return String(val).trim();
      }
    }
  }
  return '';
}

export function formatBillingMonth(nowMs = Date.now(), timeZone = DEFAULT_BILLING_TIMEZONE) {
  const safeTz = String(timeZone || DEFAULT_BILLING_TIMEZONE).trim() || DEFAULT_BILLING_TIMEZONE;
  const dt = new Date(nowMs);
  for (const tz of [safeTz, DEFAULT_BILLING_TIMEZONE, 'UTC']) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
      }).formatToParts(dt);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      if (y && m) return `${y}-${m}`;
    } catch {
      // Fallback to next timezone candidate
    }
  }
  return dt.toISOString().slice(0, 7);
}

function normalizeBillingTimezone(rawTz) {
  const candidate = String(rawTz || '').trim();
  if (!candidate) return DEFAULT_BILLING_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_BILLING_TIMEZONE;
  }
}

function extractLatestMonitoringPoint(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  let best = null;
  let bestMs = -Infinity;
  for (const pt of points) {
    if (!pt || !pt.value) continue;
    const rawTime = (pt.interval && (pt.interval.endTime || pt.interval.startTime)) || '';
    const tMs = rawTime ? Date.parse(rawTime) : 0;
    const score = Number.isFinite(tMs) ? tMs : 0;
    if (!best || score > bestMs) {
      best = pt;
      bestMs = score;
    }
  }
  if (!best) return null;
  const rawVal = best.value.int64Value ?? best.value.doubleValue ?? best.value.distributionValue?.mean ?? 0;
  const numVal = Number(rawVal);
  return {
    value: Number.isFinite(numVal) ? numVal : 0,
    endTime: (best.interval && (best.interval.endTime || best.interval.startTime)) || '',
    endMs: Number.isFinite(bestMs) ? bestMs : 0,
  };
}

export function parseRatev2WtuPool(usageSeries = [], limitSeries = [], tierMeta = {}, nowMs = Date.now()) {
  const nowSec = nowMs / 1000;
  const activeWindows = [];
  let expiredWindowCount = 0;

  for (const s of Array.isArray(usageSeries) ? usageSeries : []) {
    const labels = (s && s.metric && s.metric.labels) || {};
    const resLabels = (s && s.resource && s.resource.labels) || {};
    const wsSec = Number(labels.window_start_time || 0);
    if (!Number.isFinite(wsSec) || wsSec <= 0) continue;

    const resetSec = wsSec + RATEV2_WTU_WINDOW_SECONDS;
    if (resetSec <= nowSec) {
      expiredWindowCount += 1;
      continue;
    }

    const pt = extractLatestMonitoringPoint(s.points);
    if (!pt) continue;
    const loc = String(labels.regional_location || resLabels.location || 'global');
    activeWindows.push({
      location: loc,
      windowStartSec: wsSec,
      windowStartAt: new Date(wsSec * 1000).toISOString(),
      resetSec,
      resetAt: new Date(resetSec * 1000).toISOString(),
      remainingMs: Math.max(0, Math.round(resetSec * 1000 - nowMs)),
      netUsageWtu: Math.max(0, Math.round(pt.value)),
      latestPointAt: pt.endTime,
    });
  }

  activeWindows.sort((a, b) => {
    if (b.netUsageWtu !== a.netUsageWtu) return b.netUsageWtu - a.netUsageWtu;
    return a.resetSec - b.resetSec;
  });

  // Deduplicate limit per regional_location, preferring the most recent point
  const limitByLoc = new Map();
  for (const s of Array.isArray(limitSeries) ? limitSeries : []) {
    const labels = (s && s.metric && s.metric.labels) || {};
    const resLabels = (s && s.resource && s.resource.labels) || {};
    const loc = String(labels.regional_location || resLabels.location || 'global');
    const pt = extractLatestMonitoringPoint(s.points);
    if (!pt) continue;
    const prev = limitByLoc.get(loc);
    if (!prev || pt.endMs >= prev.endMs) {
      limitByLoc.set(loc, { limitWtu: Math.max(0, Math.round(pt.value)), endMs: pt.endMs, endTime: pt.endTime });
    }
  }

  let limitWtu = 0;
  for (const entry of limitByLoc.values()) {
    limitWtu += entry.limitWtu;
  }

  const netUsageWtu = activeWindows.reduce((acc, w) => acc + w.netUsageWtu, 0);
  const earliestResetWindow = activeWindows.length
    ? activeWindows.reduce((best, w) => (w.resetSec < best.resetSec ? w : best), activeWindows[0])
    : null;
  const locations = Array.from(new Set([
    ...Array.from(limitByLoc.keys()),
    ...activeWindows.map((w) => w.location),
  ]));
  const usedPct = limitWtu > 0 ? Number(Math.min(100, (netUsageWtu / limitWtu) * 100).toFixed(2)) : null;
  const remainingWtu = limitWtu > 0 ? Math.max(0, limitWtu - netUsageWtu) : null;

  return {
    tierId: tierMeta.tierId || 'unknown',
    label: tierMeta.label || 'Unknown Tier',
    available: Boolean(limitWtu > 0 || activeWindows.length > 0),
    netUsageWtu,
    limitWtu,
    remainingWtu,
    usedPct,
    windowSize: '7d',
    windowStartAt: earliestResetWindow ? earliestResetWindow.windowStartAt : '',
    resetAt: earliestResetWindow ? earliestResetWindow.resetAt : '',
    remainingMs: earliestResetWindow ? earliestResetWindow.remainingMs : null,
    activeWindowCount: activeWindows.length,
    expiredWindowCount,
    locations,
    windows: activeWindows.slice(0, 10),
  };
}

export function parseUserCapsStatusDoc(res, nowMs = Date.now()) {
  if (!res || !res.ok) {
    return {
      available: false,
      status: res && res.status ? res.status : 0,
      mode: 'unknown',
      enforcementBackend: '',
      billingTimezone: DEFAULT_BILLING_TIMEZONE,
      monthlyCapUsd: null,
      weeklyCapUsd: null,
      velocityCapUsd: null,
      costBasis: '',
      wifPoolId: '',
      capGroupEmail: '',
      gcdsExcluded: null,
      adminUnblockEnabled: null,
      updatedAt: '',
      stale: false,
    };
  }
  const f = (res.data && res.data.fields) || {};
  const modeRaw = String(decodeFirestoreValue(f.mode) || '').trim().toLowerCase();
  const mode = (modeRaw === 'monitor' || modeRaw === 'enforce') ? modeRaw : 'unknown';
  const monthlyCapUsd = decodeOptionalNum(f, ['monthlyCapUsd']);
  const weeklyCapUsd = decodeOptionalNum(f, ['weeklyQuotaCapUsd', 'weeklyCapUsd', 'weeklyInQuotaCapUsd']);
  const velocityCapUsd = decodeOptionalNum(f, ['velocityCapUsd']);
  const costBasis = decodeOptionalStr(f, ['costBasis']);
  const enforcementBackend = decodeOptionalStr(f, ['enforcementBackend', 'backend']).toLowerCase();
  const billingTimezone = normalizeBillingTimezone(decodeOptionalStr(f, ['billingTimezone', 'billingTz', 'timezone']));
  const wifPoolId = decodeOptionalStr(f, ['wifPoolId']);
  const capGroupEmail = decodeOptionalStr(f, ['capGroupEmail', 'groupEmail']);
  const gcdsRaw = decodeFirestoreValue(f.gcdsExcluded ?? f.gcdsExclusionVerified);
  const gcdsExcluded = typeof gcdsRaw === 'boolean' ? gcdsRaw : null;
  const unblockRaw = decodeFirestoreValue(f.adminUnblockEnabled);
  const adminUnblockEnabled = typeof unblockRaw === 'boolean' ? unblockRaw : null;
  const updatedAtRaw = decodeFirestoreValue(f.updatedAt);
  const updatedAt = updatedAtRaw ? String(updatedAtRaw) : '';
  const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const stale = Number.isFinite(updatedMs) ? (nowMs - updatedMs > 15 * 60 * 1000) : false;
  return {
    available: true,
    status: 200,
    mode,
    enforcementBackend,
    billingTimezone,
    monthlyCapUsd,
    weeklyCapUsd,
    velocityCapUsd,
    costBasis,
    wifPoolId,
    capGroupEmail,
    gcdsExcluded,
    adminUnblockEnabled,
    updatedAt,
    stale,
  };
}

function normalizeCapReason(rawReason, state) {
  const r = String(rawReason || '').trim().toLowerCase();
  if (r.includes('month')) return 'Monthly';
  if (r.includes('week')) return 'Weekly';
  if (r.includes('cool') || r.includes('veloc')) return 'Cooldown';
  if (state === 'cooldown') return 'Cooldown';
  if (state === 'capped') return 'Monthly';
  return '';
}

export function parseUserCapsDocuments(
  res,
  targetMonthOverride = '',
  { billingTimezone = DEFAULT_BILLING_TIMEZONE, nowMs = Date.now() } = {}
) {
  if (!res || !res.ok) return [];
  const targetMonth = String(targetMonthOverride || '').trim() || formatBillingMonth(nowMs, billingTimezone);
  const docs = Array.isArray(res.data && res.data.documents) ? res.data.documents : [];
  const rows = [];
  for (const d of docs) {
    const f = (d && d.fields) || {};
    const docId = String((d && d.name) || '').split('/').pop() || '';
    const user = String(decodeFirestoreValue(f.user) || docId.replace(/^\d{4}-\d{2}_/, '') || '(unknown)');
    const month = String(decodeFirestoreValue(f.month) || (docId.match(/^(\d{4}-\d{2})_/)?.[1] || ''));
    if (month !== targetMonth) continue;
    const usd = Number(decodeFirestoreValue(f.usd) || 0);
    const wtu = Number(decodeFirestoreValue(f.wtu) || 0);
    const tokens = Number(decodeFirestoreValue(f.tokens) || 0);
    const calls = Number(decodeFirestoreValue(f.calls) || 0);
    const state = String(decodeFirestoreValue(f.state) || 'ok').toLowerCase();
    const cooldownUntil = decodeFirestoreValue(f.cooldownUntil);
    const updatedAt = decodeFirestoreValue(f.updatedAt);

    // Spend-Cap v2 canonical fields (with clean null/0 fallbacks for existing v1 documents)
    const weeklyInQuotaUsd = decodeOptionalNum(f, ['weeklyInQuotaUsd', 'weeklyUsd']);
    const inQuotaUsd = decodeOptionalNum(f, ['inQuotaUsd']);
    const monthlyOverageUsd = decodeOptionalNum(f, ['overageUsd', 'monthlyOverageUsd', 'monthlyOverage3pUsd', 'overage3pUsd']);
    const thirdPartyUsd = decodeOptionalNum(f, ['thirdPartyUsd']);
    const resetOffsetUsd = decodeOptionalNum(f, ['resetOffsetMonthlyUsd', 'resetOffsetUsd', 'monthlyResetOffsetUsd', 'offsetUsd']) ?? 0;
    const weeklyResetOffsetUsd = decodeOptionalNum(f, ['resetOffsetWeeklyUsd', 'weeklyResetOffsetUsd']) ?? 0;
    const explicitEffective = decodeOptionalNum(f, ['effectiveMonthlyUsd', 'effectiveMeterUsd', 'effectiveUsd', 'activeMeterUsd']);
    const grossUsd = Number.isFinite(usd) ? usd : 0;
    const effectiveMeterUsd = explicitEffective !== null
      ? Math.max(0, Number(explicitEffective.toFixed(4)))
      : Math.max(0, Number((grossUsd - resetOffsetUsd).toFixed(4)));
    const rawCapReason = decodeOptionalStr(f, ['capReason', 'blockReason', 'reason']);
    const capReason = normalizeCapReason(rawCapReason, state);
    const principal = decodeOptionalStr(f, ['principal']);
    const principalKind = decodeOptionalStr(f, ['principalKind']).toLowerCase() || (principal.includes('/workforcePools/') ? 'wif' : 'google');
    const isV2 = Boolean(
      weeklyInQuotaUsd !== null ||
      inQuotaUsd !== null ||
      monthlyOverageUsd !== null ||
      thirdPartyUsd !== null ||
      resetOffsetUsd > 0 ||
      weeklyResetOffsetUsd > 0 ||
      explicitEffective !== null ||
      rawCapReason
    );

    rows.push({
      docId,
      user,
      principal,
      principalKind,
      month,
      usd: grossUsd,
      inQuotaUsd,
      weeklyInQuotaUsd,
      monthlyOverageUsd,
      thirdPartyUsd,
      resetOffsetUsd,
      weeklyResetOffsetUsd,
      effectiveMeterUsd,
      capReason,
      isV2,
      wtu: Number.isFinite(wtu) ? wtu : 0,
      tokens: Number.isFinite(tokens) ? tokens : 0,
      calls: Number.isFinite(calls) ? calls : 0,
      state,
      cooldownUntil: cooldownUntil ? String(cooldownUntil) : '',
      updatedAt: updatedAt ? String(updatedAt) : '',
    });
  }
  rows.sort((a, b) => {
    if (b.effectiveMeterUsd !== a.effectiveMeterUsd) return b.effectiveMeterUsd - a.effectiveMeterUsd;
    if (b.usd !== a.usd) return b.usd - a.usd;
    return a.user.localeCompare(b.user);
  });
  return rows;
}

export function classifySourceStatus(res, okLabel = 'Live') {
  if (res && res.ok) return { ok: true, statusLabel: okLabel, error: '' };
  const err = String((res && res.error) || 'Unavailable');
  if (/not found|404|not linked/i.test(err)) return { ok: false, statusLabel: 'Not Configured', error: err };
  if (/permission|denied|403|unauthorized/i.test(err)) return { ok: false, statusLabel: 'Permission Needed', error: err };
  if (/disabled|has not been used|not enabled/i.test(err)) return { ok: false, statusLabel: 'API Disabled', error: err };
  return { ok: false, statusLabel: 'Unavailable', error: err };
}

function mapBqUserRows(rows) {
  return rows.map((r) => {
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
}

function mapBqModelRows(rows) {
  return rows.map((r) => {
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
}

export async function fetchLiveProjectDashboards(
  projectId,
  windowDays = 30,
  { tokenResolver = resolveAccessToken, httpRequester = httpsJsonRequest } = {}
) {
  const cleanProj = String(projectId || '').trim();
  if (!PROJECT_ID_RE.test(cleanProj)) {
    return { ok: false, status: 400, error: 'Valid GCP projectId matching ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ is required.' };
  }
  const days = [7, 30, 90].includes(Number(windowDays)) ? Number(windowDays) : 30;

  let auth = await tokenResolver({ forceRefresh: false });
  if (!auth || !auth.token) {
    return {
      ok: false,
      status: 401,
      error: 'Unable to acquire keyless GCP access token from Cloud Run metadata server or local ADC.',
    };
  }

  async function gcpGetJson(urlStr, accessToken) {
    try {
      const res = await httpRequester(urlStr, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-goog-user-project': cleanProj,
        },
        timeoutMs: 12000,
        maxBytes: MAX_API_BYTES,
      });
      if (res.status >= 200 && res.status < 300) {
        return { ok: true, status: res.status, data: res.json || {} };
      }
      const msg = (res.json && res.json.error && res.json.error.message) || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: sanitizeApiError(msg, res.status) };
    } catch (err) {
      return { ok: false, status: 0, error: sanitizeApiError(err && err.message) };
    }
  }

  async function gcpPostJson(urlStr, accessToken, bodyObj) {
    try {
      const bodyStr = bodyObj !== null && bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
      const headers = {
        Authorization: `Bearer ${accessToken}`,
        'x-goog-user-project': cleanProj,
      };
      if (bodyStr) headers['Content-Type'] = 'application/json';
      const res = await httpRequester(urlStr, {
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
      return { ok: false, status: res.status, error: sanitizeApiError(msg, res.status) };
    } catch (err) {
      return { ok: false, status: 0, error: sanitizeApiError(err && err.message) };
    }
  }

  async function runReadOnlyBq(accessToken, sql) {
    const payload = JSON.stringify({
      query: sql,
      useLegacySql: false,
      parameterMode: 'NAMED',
      queryParameters: [
        { name: 'windowDays', parameterType: { type: 'INT64' }, parameterValue: { value: String(days) } },
      ],
      maximumBytesBilled: String(BQ_MAX_BYTES_BILLED),
      timeoutMs: 10000,
    });
    try {
      const res = await httpRequester(
        `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(cleanProj)}/queries`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'x-goog-user-project': cleanProj,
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
      return { ok: false, status: res.status, error: sanitizeApiError(msg, res.status), rows: [] };
    } catch (err) {
      return { ok: false, status: 0, error: sanitizeApiError(err && err.message), rows: [] };
    }
  }

  const encProj = encodeURIComponent(cleanProj);

  async function listCandidateBqDatasets(tok) {
    const dsListRes = await gcpGetJson(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets?maxResults=100`,
      tok
    );
    if (!dsListRes.ok || !Array.isArray(dsListRes.data.datasets)) return [];
    return dsListRes.data.datasets
      .map((d) => String((d.datasetReference && d.datasetReference.datasetId) || '').trim())
      .filter((id) => DATASET_ID_RE.test(id));
  }

  async function fetchPaginatedUserLicenses(tok, loc, host) {
    const baseUrl = `${host}/projects/${encProj}/locations/${loc}/userStores/default_user_store/userLicenses?pageSize=200`;
    const first = await gcpGetJson(baseUrl, tok);
    if (!first.ok) return first;
    const merged = Array.isArray(first.data.userLicenses) ? [...first.data.userLicenses] : [];
    let pageToken = first.data.nextPageToken ? String(first.data.nextPageToken) : '';
    for (let page = 1; page < 5 && pageToken; page++) {
      const nextRes = await gcpGetJson(`${baseUrl}&pageToken=${encodeURIComponent(pageToken)}`, tok);
      if (!nextRes.ok || !Array.isArray(nextRes.data.userLicenses)) break;
      merged.push(...nextRes.data.userLicenses);
      pageToken = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
    }
    return { ok: true, status: first.status, data: { ...first.data, userLicenses: merged } };
  }

  async function fetchDiscoveryLocation(tok, loc, host) {
    const [dsRes, engRes, ulRes, lcRes] = await Promise.all([
      gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/collections/default_collection/dataStores?pageSize=100`, tok),
      gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/collections/default_collection/engines?pageSize=100`, tok),
      fetchPaginatedUserLicenses(tok, loc, host),
      gcpGetJson(`${host}/projects/${encProj}/locations/${loc}/licenseConfigs?pageSize=100`, tok),
    ]);
    return { loc, dsRes, engRes, ulRes, lcRes };
  }

  async function queryTraceAllSpans(tok, datasetsPromise) {
    let targetDataset = 'trace_link';
    let sumRes = await runReadOnlyBq(tok, buildAllSpansSummarySql(cleanProj, targetDataset));

    if (!sumRes.ok && /not found/i.test(sumRes.error || '')) {
      const allDs = await datasetsPromise;
      const candidateDatasets = allDs
        .filter((id) => id !== 'trace_link')
        .sort((a, b) => (/trace|otel|telemetry|span/i.test(a) ? 0 : 1) - (/trace|otel|telemetry|span/i.test(b) ? 0 : 1))
        .slice(0, 10);

      for (const dsId of candidateDatasets) {
        const tblRes = await gcpGetJson(
          `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(dsId)}/tables/_AllSpans`,
          tok
        );
        if (tblRes.ok) {
          targetDataset = dsId;
          sumRes = await runReadOnlyBq(tok, buildAllSpansSummarySql(cleanProj, targetDataset));
          break;
        }
      }
    }

    let topOpsRes = { ok: false, rows: [], error: '' };
    let dailyRes = { ok: false, rows: [], error: '' };
    let modelsRes = { ok: false, rows: [], error: '' };
    if (sumRes.ok) {
      [topOpsRes, dailyRes, modelsRes] = await Promise.all([
        runReadOnlyBq(tok, buildAllSpansTopOpsSql(cleanProj, targetDataset)),
        runReadOnlyBq(tok, buildAllSpansDailySql(cleanProj, targetDataset)),
        runReadOnlyBq(tok, buildAllSpansModelsSql(cleanProj, targetDataset)),
      ]);
    }

    return {
      datasetId: targetDataset,
      tablePath: `${cleanProj}.${targetDataset}._AllSpans`,
      sumRes,
      topOpsRes,
      dailyRes,
      modelsRes,
    };
  }

  async function queryBaicTokenomics(tok, datasetsPromise) {
    const allDs = await datasetsPromise;
    const sortedDs = [...allDs]
      .sort((a, b) => {
        const score = (x) => (/ge_ediscovery|ai_token|token_analytics|finops/i.test(x) ? 0 : /log|audit|analytics|telemetry/i.test(x) ? 1 : 2);
        return score(a) - score(b);
      })
      .slice(0, 20);

    const checkTablesInBatches = async (datasets, tableName) => {
      for (let i = 0; i < datasets.length; i += 5) {
        const batch = datasets.slice(i, i + 5);
        const hits = await Promise.all(
          batch.map(async (ds) => {
            const res = await gcpGetJson(
              `https://bigquery.googleapis.com/bigquery/v2/projects/${encProj}/datasets/${encodeURIComponent(ds)}/tables/${encodeURIComponent(tableName)}`,
              tok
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
        runReadOnlyBq(tok, buildBaicUsersSql(cleanProj, sinkDs, BAIC_TABLE)),
        runReadOnlyBq(tok, buildBaicModelsSql(cleanProj, sinkDs, BAIC_TABLE)),
      ]);
      if (uRes.ok) {
        return summarizeBaicBreakdown(
          'bigquery-sink',
          `${cleanProj}.${sinkDs}.${BAIC_TABLE}`,
          '',
          mapBqUserRows(uRes.rows),
          mRes.ok ? mapBqModelRows(mRes.rows) : []
        );
      }
    }

    // (b) Log Analytics _AllLogs linked dataset
    const logDsCandidates = allDs.filter((d) => /log|default|analytics/i.test(d)).slice(0, 10);
    const allLogsDs = await checkTablesInBatches(logDsCandidates, '_AllLogs');
    if (allLogsDs) {
      const [uRes, mRes] = await Promise.all([
        runReadOnlyBq(tok, buildAllLogsBaicUsersSql(cleanProj, allLogsDs)),
        runReadOnlyBq(tok, buildAllLogsBaicModelsSql(cleanProj, allLogsDs)),
      ]);
      if (uRes.ok && uRes.rows.length > 0) {
        return summarizeBaicBreakdown(
          'all-logs-analytics',
          `${cleanProj}.${allLogsDs}._AllLogs`,
          '',
          mapBqUserRows(uRes.rows),
          mRes.ok ? mapBqModelRows(mRes.rows) : []
        );
      }
    }

    // (c) Fallback read-only Cloud Logging entries:list probe
    const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
    const logRes = await gcpPostJson('https://logging.googleapis.com/v2/entries:list', tok, {
      resourceNames: [`projects/${cleanProj}`],
      filter: `logName="projects/${cleanProj}/logs/businessaicode.googleapis.com%2Finference_response" AND timestamp>="${sinceIso}"`,
      orderBy: 'timestamp desc',
      pageSize: 100,
    });
    if (logRes.ok && Array.isArray(logRes.data.entries) && logRes.data.entries.length > 0) {
      const agg = aggregateBaicLoggingEntries(logRes.data.entries);
      return summarizeBaicBreakdown(
        'cloud-logging-entries',
        `projects/${cleanProj}/logs/businessaicode.googleapis.com/inference_response (last ${logRes.data.entries.length} entries)`,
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

  async function fetchProjectSpendCaps(tok, billingAccountName, projectNumberResource) {
    const cleanAcct = String(billingAccountName || '').trim();
    if (!cleanAcct || !BILLING_ACCOUNT_RE.test(cleanAcct)) {
      return { status: 'no-billing', error: 'No active Cloud Billing account attached', aiplatformCap: null, cloudRunCap: null, budgets: [] };
    }
    const budRes = await gcpGetJson(`https://billingbudgets.googleapis.com/v1/${cleanAcct}/budgets`, tok);
    if (!budRes.ok) {
      const cls = classifySourceStatus(budRes);
      const st = cls.statusLabel === 'API Disabled' ? 'api-disabled' : cls.statusLabel === 'Permission Needed' ? 'permission-denied' : 'error';
      return { status: st, error: budRes.error || 'Unable to query Cloud Billing Budgets API', aiplatformCap: null, cloudRunCap: null, budgets: [] };
    }

    const allBudgets = Array.isArray(budRes.data.budgets) ? budRes.data.budgets : [];
    const pNumStr = String(projectNumberResource || '').trim();
    const pIdResource = `projects/${cleanProj}`;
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
      const outputState = spendCap && spendCap.outputState
        ? String(spendCap.outputState)
        : (Array.isArray(b.thresholdRules) && b.thresholdRules.length ? 'ALERT_ONLY' : 'CONFIGURED');
      const isAi = svcs.includes('services/C7E2-9256-1C43') || /vertex|aiplatform|gemini|claude|antigravity|\bai\b/i.test(name);
      const isRun = svcs.includes('services/152E-C115-5142') || /cloud\s*run|run\.googleapis/i.test(name);
      return { name, amountUsd, services: svcs, outputState, isAi, isRun };
    });

    return {
      status: normalized.length > 0 ? 'configured' : 'none-for-project',
      error: '',
      aiplatformCap: normalized.find((b) => b.isAi) || null,
      cloudRunCap: normalized.find((b) => b.isRun) || null,
      budgets: normalized.slice(0, 12),
    };
  }

  async function fetchMonitoringTimeSeries(tok, metricType, lookbackNowMs) {
    const endIso = new Date(lookbackNowMs).toISOString();
    const startIso = new Date(lookbackNowMs - RATEV2_WTU_WINDOW_SECONDS * 1000).toISOString();
    const baseQs = new URLSearchParams({
      filter: `metric.type="${metricType}"`,
      'interval.startTime': startIso,
      'interval.endTime': endIso,
      'aggregation.alignmentPeriod': '3600s',
      'aggregation.perSeriesAligner': 'ALIGN_MAX',
    });
    const baseUrl = `https://monitoring.googleapis.com/v3/projects/${encProj}/timeSeries?${baseQs.toString()}`;
    const first = await gcpGetJson(baseUrl, tok);
    if (!first.ok) return first;
    const merged = Array.isArray(first.data.timeSeries) ? [...first.data.timeSeries] : [];
    let pageToken = first.data.nextPageToken ? String(first.data.nextPageToken) : '';
    for (let page = 1; page < 5 && pageToken; page++) {
      const nextRes = await gcpGetJson(`${baseUrl}&pageToken=${encodeURIComponent(pageToken)}`, tok);
      if (!nextRes.ok || !Array.isArray(nextRes.data.timeSeries)) break;
      merged.push(...nextRes.data.timeSeries);
      pageToken = nextRes.data.nextPageToken ? String(nextRes.data.nextPageToken) : '';
    }
    return { ok: true, status: first.status, data: { timeSeries: merged } };
  }

  async function fetchOrgWtuPools(tok) {
    const sampleMs = Date.now();
    const tierResults = await Promise.all(
      RATEV2_WTU_TIERS.map(async (tier) => {
        const [usageRes, limitRes] = await Promise.all([
          fetchMonitoringTimeSeries(tok, tier.usageMetric, sampleMs),
          fetchMonitoringTimeSeries(tok, tier.limitMetric, sampleMs),
        ]);
        const ok = usageRes.ok || limitRes.ok;
        const status = !usageRes.ok && usageRes.status ? usageRes.status : (limitRes.status || usageRes.status || 0);
        const error = !ok ? (usageRes.error || limitRes.error || 'Cloud Monitoring unavailable') : '';
        const parsed = parseRatev2WtuPool(
          usageRes.ok ? usageRes.data.timeSeries : [],
          limitRes.ok ? limitRes.data.timeSeries : [],
          tier,
          sampleMs
        );
        return { tierId: tier.tierId, ok, status, error, parsed };
      })
    );
    const any401 = tierResults.some((r) => r.status === 401);
    const anyOk = tierResults.some((r) => r.ok);
    const firstErr = tierResults.map((r) => r.error).find(Boolean) || '';
    const byId = Object.fromEntries(tierResults.map((r) => [r.tierId, r.parsed]));
    return {
      ok: anyOk,
      any401,
      status: anyOk ? 200 : (tierResults[0]?.status || 0),
      error: anyOk ? '' : firstErr,
      checkedAt: new Date(sampleMs).toISOString(),
      enterprisePlus: byId.enterprise_plus,
      enterpriseStandard: byId.enterprise_standard,
      tiers: [byId.enterprise_plus, byId.enterprise_standard].filter(Boolean),
    };
  }

  async function runParallelBatch(tok) {
    const datasetsPromise = listCandidateBqDatasets(tok);
    return Promise.all([
      Promise.all(DE_ENDPOINTS.map((ep) => fetchDiscoveryLocation(tok, ep.loc, ep.host))),
      gcpGetJson(`https://cloudbilling.googleapis.com/v1/projects/${encProj}/billingInfo`, tok),
      gcpGetJson(`https://run.googleapis.com/v2/projects/${encProj}/locations/-/services?pageSize=100`, tok),
      gcpPostJson(`https://cloudresourcemanager.googleapis.com/v1/projects/${encProj}:getIamPolicy`, tok, { options: { requestedPolicyVersion: 3 } }),
      gcpGetJson(`https://cloudresourcemanager.googleapis.com/v3/projects/${encProj}`, tok),
      queryTraceAllSpans(tok, datasetsPromise),
      queryBaicTokenomics(tok, datasetsPromise),
      gcpGetJson(`https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/usage?pageSize=300`, tok),
      gcpGetJson(`https://firestore.googleapis.com/v1/projects/${encProj}/databases/agy-spend-caps/documents/status/service`, tok),
      fetchOrgWtuPools(tok),
    ]);
  }

  let [deByLoc, billRes, runRes, iamRes, crmProjRes, bqTrace, baicTokenomics, userCapsRes, userCapsStatusRes, orgWtuPool] = await runParallelBatch(auth.token);

  const any401 =
    deByLoc.some((d) => [d.dsRes, d.engRes, d.ulRes, d.lcRes].some((r) => r.status === 401)) ||
    [billRes, runRes, iamRes, crmProjRes, userCapsRes, userCapsStatusRes].some((r) => r.status === 401) ||
    Boolean(orgWtuPool && orgWtuPool.any401);
  if (any401) {
    clearAuthCache();
    const refreshed = await tokenResolver({ forceRefresh: true });
    if (refreshed && refreshed.token && refreshed.token !== auth.token) {
      auth = refreshed;
      [deByLoc, billRes, runRes, iamRes, crmProjRes, bqTrace, baicTokenomics, userCapsRes, userCapsStatusRes, orgWtuPool] = await runParallelBatch(auth.token);
    }
  }

  const projectNumberResource = crmProjRes.ok && crmProjRes.data && crmProjRes.data.name ? String(crmProjRes.data.name) : '';
  const billingAccountName = billRes.ok && billRes.data && billRes.data.billingEnabled ? String(billRes.data.billingAccountName || '') : '';
  const spendCaps = await fetchProjectSpendCaps(auth.token, billingAccountName, projectNumberResource);

  const checkedAt = new Date().toISOString();
  const nowMs = Date.now();
  const dayMs = 86400 * 1000;

  // 1. Multi-region Discovery Engine: licenseConfigs & deduplicated userLicenses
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
      const tierBase = String(c.subscriptionTier || 'UNSPECIFIED').replace(TIER_PREFIX_RE, '').replace(/_/g, ' ');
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
        start: String(
          c.startDate
            ? `${c.startDate.year || ''}-${String(c.startDate.month || '').padStart(2, '0')}-${String(c.startDate.day || '').padStart(2, '0')}`
            : (c.createTime || '').slice(0, 10)
        ) || 'Live',
        renewal: c.endDate
          ? `Ends ${c.endDate.year || ''}-${String(c.endDate.month || '').padStart(2, '0')}-${String(c.endDate.day || '').padStart(2, '0')}`
          : String(c.subscriptionTerm || '').replace(/^SUBSCRIPTION_TERM_/, ''),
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
        assigned: String(u.createTime || '').slice(0, 10) || '-',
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

  // 2. Multi-region Discovery Engine: engines & dataStores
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
  const locationsWithData = deByLoc
    .filter((b) => {
      const dsN = b.dsRes.ok && Array.isArray(b.dsRes.data.dataStores) ? b.dsRes.data.dataStores.length : 0;
      const engN = b.engRes.ok && Array.isArray(b.engRes.data.engines) ? b.engRes.data.engines.length : 0;
      const lcN = b.lcRes.ok && Array.isArray(b.lcRes.data.licenseConfigs) ? b.lcRes.data.licenseConfigs.length : 0;
      const ulN = b.ulRes.ok && Array.isArray(b.ulRes.data.userLicenses) ? b.ulRes.data.userLicenses.length : 0;
      return dsN + engN + lcN + ulN > 0;
    })
    .map((b) => b.loc);
  const activeLocations = locationsWithData.length > 0 ? locationsWithData : apiOkLocations;

  // 3. Cloud Run v2 Services & Project IAM Policy Posture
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
  const dailyDates = dailyRows.map((r) => String(r.f?.[0]?.v || ''));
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

  // 5. Billing Info & Firestore User Caps
  const billingEnabled = Boolean(billRes.ok && billRes.data.billingEnabled);
  const billingAccount = billRes.ok ? String(billRes.data.billingAccountName || '').replace(/^billingAccounts\//, '') : '';

  const discoveryOk = dsAnyOk || engAnyOk || ulAnyOk || lcAnyOk;
  const runIamOk = runRes.ok || iamRes.ok;
  const locSummaryStr = activeLocations.length ? activeLocations.join(' + ') : 'global + us';
  const firstDeOk =
    deByLoc.map((b) => b.lcRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.ulRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.engRes).find((r) => r.ok) ||
    deByLoc.map((b) => b.dsRes).find((r) => r.ok) ||
    deByLoc[0].lcRes;
  const firstDeErr = deByLoc.map((b) => b.lcRes.error || b.ulRes.error || b.dsRes.error).find(Boolean) || 'Discovery Engine API unavailable';

  const userCapsService = parseUserCapsStatusDoc(userCapsStatusRes, nowMs);
  const billingTimezone = userCapsService.billingTimezone || DEFAULT_BILLING_TIMEZONE;
  const currentBillingMonth = formatBillingMonth(nowMs, billingTimezone);
  const userCapsRows = parseUserCapsDocuments(userCapsRes, currentBillingMonth, { billingTimezone, nowMs });
  const userCapsCapped = userCapsRows.filter((r) => r.state === 'capped').length;
  const userCapsCooldown = userCapsRows.filter((r) => r.state === 'cooldown').length;
  const userCapsTotalUsd = Number(userCapsRows.reduce((acc, r) => acc + r.usd, 0).toFixed(4));
  const userCapsEffectiveUsd = Number(userCapsRows.reduce((acc, r) => acc + r.effectiveMeterUsd, 0).toFixed(4));
  const userCapsOk = Boolean(userCapsRes && userCapsRes.ok);
  const userCapsModeDesc = userCapsService.mode === 'enforce'
    ? 'blocking is on'
    : (userCapsService.mode === 'monitor' ? 'metering only (nobody is blocked)' : 'mode: unknown');
  const userCapsStatusLabel = !userCapsOk
    ? classifySourceStatus(userCapsRes).statusLabel
    : userCapsService.stale
      ? 'Service Not Reporting'
      : (userCapsService.mode === 'enforce' ? 'Blocking On' : (userCapsService.mode === 'monitor' ? 'Metering Only' : 'Mode Unknown'));
  const userCapsCapSuffix = userCapsService.monthlyCapUsd !== null ? ` · default cap $${userCapsService.monthlyCapUsd}` : '';
  const userCapsStaleSuffix = userCapsService.stale ? ' · service not reporting' : '';

  const wtuPlus = orgWtuPool && orgWtuPool.enterprisePlus;
  const wtuStd = orgWtuPool && orgWtuPool.enterpriseStandard;
  const wtuLiveTiers = [wtuPlus, wtuStd].filter((t) => t && t.available);
  const wtuDetailParts = [];
  if (wtuPlus && wtuPlus.available) {
    wtuDetailParts.push(
      `Plus ${wtuPlus.usedPct !== null ? `${wtuPlus.usedPct}%` : 'active'} (${wtuPlus.netUsageWtu.toLocaleString('en-US')} / ${wtuPlus.limitWtu.toLocaleString('en-US')} WTU)`
    );
  }
  if (wtuStd && wtuStd.available) {
    wtuDetailParts.push(
      `Std ${wtuStd.usedPct !== null ? `${wtuStd.usedPct}%` : 'active'} (${wtuStd.netUsageWtu.toLocaleString('en-US')} / ${wtuStd.limitWtu.toLocaleString('en-US')} WTU)`
    );
  }
  const wtuSourceStatus = orgWtuPool && orgWtuPool.ok
    ? {
        ok: true,
        statusLabel: wtuLiveTiers.length > 0 ? 'Live' : 'No Active Window',
        error: '',
      }
    : classifySourceStatus(orgWtuPool);

  const traceStatus = traceLive ? { ok: true, statusLabel: 'Live', error: '' } : classifySourceStatus(bqTrace.sumRes);

  const telemetrySources = {
    discoveryEngine: {
      label: 'Discovery Engine',
      ...classifySourceStatus(firstDeOk, 'Live'),
      activeLocations,
      detail: discoveryOk
        ? `${provisionedSeats} provisioned · ${assignedSeats} assigned · ${engines.length} engines · ${dataStores.length} stores (${locSummaryStr})`
        : firstDeErr,
    },
    orgWtuPool: {
      label: 'Org WTU Pool (7d)',
      ...wtuSourceStatus,
      detail: orgWtuPool && orgWtuPool.ok
        ? (wtuDetailParts.length ? wtuDetailParts.join(' · ') : 'Cloud Monitoring reachable · no active 7d ratev2 windows')
        : ((orgWtuPool && orgWtuPool.error) || 'Cloud Monitoring ratev2 metrics unavailable'),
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
      ...traceStatus,
      bqTable: bqTrace.tablePath,
      maximumBytesBilled: BQ_MAX_BYTES_BILLED,
      detail: traceLive
        ? `${totalOtelSpans.toLocaleString('en-US')} spans (${days}d · ${bqTrace.datasetId}._AllSpans)`
        : (bqTrace.sumRes.error || `${bqTrace.tablePath} not linked`),
    },
    billing: {
      label: 'Billing & Budgets',
      ...classifySourceStatus(billRes, billingEnabled ? 'Live (Active)' : 'Live (Disabled)'),
      billingEnabled,
      billingAccount,
      detail: billRes.ok
        ? (billingEnabled ? `Billing Active${billingAccount ? ` (${billingAccount})` : ''}` : 'Billing Disabled on Project')
        : (billRes.error || 'Cloud Billing API unavailable'),
    },
    userCaps: {
      label: 'User Caps (Firestore)',
      ok: userCapsOk,
      statusLabel: userCapsStatusLabel,
      error: userCapsOk ? '' : (userCapsRes.error || ''),
      detail: userCapsOk
        ? `${userCapsRows.length} user(s) (${currentBillingMonth} ${billingTimezone === DEFAULT_BILLING_TIMEZONE ? 'PT' : billingTimezone}) · ${userCapsModeDesc}${userCapsCapSuffix}${userCapsStaleSuffix}`
        : (userCapsRes.error && /permission|denied|403/i.test(userCapsRes.error)
            ? 'Firestore agy-spend-caps requires read permission'
            : 'Server-side per-user caps (agy-spend-caps) not configured'),
    },
  };

  const listPupm = 30;
  const pooledQuotaUsd = paidSeats * listPupm;
  const inferredMau = ulAnyOk ? active30dUsers : 0;
  const baicSummary = baicTokenomics.summary;
  const combinedTokens = baicSummary.totalTokens + geSpanTokens;

  const snapshot = {
    projectId: cleanProj,
    region: cloudRunServices[0]?.region || process.env.DEFAULT_REGION || 'us-central1',
    sampleData: false,
    liveSource: 'gcp-rest-live',
    generatedAt: checkedAt.slice(0, 19).replace('T', ' ') + ' UTC',
    checkedAt,
    auditCompleted: iamRes.ok || runRes.ok,
    timeRange: `Last ${days} days (Live GCP REST)`,
    windowDays: days,
    privacyNotice: "Metadata-only logging (no prompts, code or responses; includes each user's email)",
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
      zone2InternalApps: cloudRunServices.length,
      iapProtectedApps: iapEnabledCount,
    },
    devTools: {
      available: traceLive,
      statusLabel: traceStatus.statusLabel,
      error: telemetrySources.traceBigQuery.error,
      datasetId: bqTrace.datasetId,
      bqTable: bqTrace.tablePath,
      dau: ulAnyOk ? active30dUsers : null,
      mau: ulAnyOk ? inferredMau : null,
      totalOtelSpans,
      llmSpans,
      agentSpans,
      connectorSpans,
      toolSpans,
      mcpSpans,
      dailyDates,
      apiCallsSeries: dailyTotalSeries,
      toolCallsSeries: dailyLlmSeries,
      toolAcceptedSeries: dailyToolSeries,
      topSkills: topOperations,
    },
    usageSpend: {
      location: locSummaryStr,
      billingEnabled,
      billingAccount,
      dailyResetNote: `Live read-only snapshot from ${cleanProj} across Discovery Engine (${locSummaryStr}), Cloud Billing, and Cloud Run v2. BigQuery queries enforce a 1 GB maximumBytesBilled cap.`,
      monthlyBudgetFloorUsd: (spendCaps.cloudRunCap && spendCaps.cloudRunCap.amountUsd) || 3500,
      pooledLayers: [
        {
          layer: 'Gemini Enterprise Pooled Licenses (Discovery Engine)',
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
            { name: 'BigQuery _AllSpans Bytes Processed vs Cap', used: bqTrace.sumRes.totalBytesProcessed || 0, limit: BQ_MAX_BYTES_BILLED, unit: 'bytes' },
          ],
        },
      ],
      byService: [
        {
          service: 'Cloud Billing Status',
          costUsd: null,
          statusText: billingEnabled ? `Enabled (${billingAccount || 'Linked'})` : (billRes.ok ? 'Disabled' : telemetrySources.billing.statusLabel),
          note: 'Live billingInfo check',
        },
        {
          service: 'Discovery Engine Licenses',
          costUsd: pooledQuotaUsd,
          statusText: paidSeats > 0 ? `${paidSeats} paid x $${listPupm} list PUPM est.` : `${trialSeats} Free Trial ($0 paid pool)`,
          note: `${activeSubscriptions.length} active config(s)`,
        },
        {
          service: 'Cloud Run Services',
          costUsd: null,
          statusText: `${cloudRunServices.length} deployed (${iapEnabledCount} IAP)`,
          note: `${defaultComputeSaServices} default Compute SA`,
        },
      ],
      budgets: spendCaps.budgets || [],
      budgetsStatus: spendCaps.status,
      budgetsError: spendCaps.error,
      orgWtuPool: {
        ok: Boolean(orgWtuPool && orgWtuPool.ok),
        error: (orgWtuPool && orgWtuPool.error) || '',
        checkedAt: (orgWtuPool && orgWtuPool.checkedAt) || checkedAt,
        enterprisePlus: wtuPlus,
        enterpriseStandard: wtuStd,
        tiers: (orgWtuPool && orgWtuPool.tiers) || [],
      },
    },
    managedUsers: {
      available: ulAnyOk,
      autoAssignLicenses: activeSubscriptions.length > 0,
      autoAssignSubId: activeSubscriptions[0]?.id || '',
      subscriptions,
      users,
    },
    dataStores,
    discoveryEngines: engines,
    security: {
      iamLive: iamRes.ok,
      runLive: runRes.ok,
      authMode: iapEnabledCount > 0 ? `${iapEnabledCount}/${cloudRunServices.length} Cloud Run IAP` : (runRes.ok ? 'No IAP Services Detected' : 'Unavailable'),
      resourceAccessControl: sdpProtectedCount > 0 ? `${sdpProtectedCount}/${dataStores.length} SDP Protected` : `${cloudRunServices.length} Cloud Run Services`,
      primitiveRoles: iamRes.ok ? primitiveRoles : null,
      ownerBindings: iamRes.ok ? ownerBindings : null,
      editorBindings: iamRes.ok ? editorBindings : null,
      saAdminBindings: iamRes.ok ? saAdminBindings : null,
      defaultComputeSaServices: runRes.ok ? defaultComputeSaServices : null,
      unauthenticatedServices: runRes.ok ? unauthenticatedServices : null,
      sdpProtectedCount,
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
      orgWtuPool: {
        ok: Boolean(orgWtuPool && orgWtuPool.ok),
        error: (orgWtuPool && orgWtuPool.error) || '',
        checkedAt: (orgWtuPool && orgWtuPool.checkedAt) || checkedAt,
        enterprisePlus: wtuPlus,
        enterpriseStandard: wtuStd,
        tiers: (orgWtuPool && orgWtuPool.tiers) || [],
      },
      userCaps: {
        available: userCapsOk,
        status: userCapsOk ? 'configured' : 'not-set-up',
        database: 'agy-spend-caps',
        collection: 'usage',
        billingTimezone,
        currentMonth: currentBillingMonth,
        mode: userCapsService.mode,
        enforcementBackend: userCapsService.enforcementBackend,
        monthlyCapUsd: userCapsService.monthlyCapUsd,
        weeklyCapUsd: userCapsService.weeklyCapUsd,
        velocityCapUsd: userCapsService.velocityCapUsd,
        costBasis: userCapsService.costBasis,
        wifPoolId: userCapsService.wifPoolId,
        capGroupEmail: userCapsService.capGroupEmail,
        gcdsExcluded: userCapsService.gcdsExcluded,
        adminUnblockEnabled: userCapsService.adminUnblockEnabled,
        updatedAt: userCapsService.updatedAt,
        stale: userCapsService.stale,
        serviceStatusAvailable: userCapsService.available,
        rows: userCapsRows,
        summary: {
          month: currentBillingMonth,
          billingTimezone,
          totalUsers: userCapsRows.length,
          totalUsd: userCapsTotalUsd,
          effectiveUsd: userCapsEffectiveUsd,
          cappedCount: userCapsCapped,
          cooldownCount: userCapsCooldown,
        },
      },
      monthlyCloudFloorUsd: (spendCaps.cloudRunCap && spendCaps.cloudRunCap.amountUsd) || 3500,
      perUserSoftCapUsd: 35,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (PayGo outside pooled quota)', enabled: baicSummary.anthropicCalls > 0 },
        { name: 'Claude Sonnet 5.5 (PayGo outside pooled quota)', enabled: baicSummary.anthropicCalls > 0 },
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
