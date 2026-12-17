// Antigravity per-user spend cap service (server-side cap, no client install).
//
// Flow: Cloud Logging sink -> Pub/Sub push -> this service -> Firestore counters
//       -> enforcement backend:
//            - cloud_identity_group (default): Cloud Identity security group -> IAM deny policy
//            - iam_deny_policy (WIF-native): project IAM v2 Deny policy updated directly via etag
//            - auto (mixed fleet): Cloud Identity group for Google users + IAM v2 Deny policy for WIF users
//
// Privacy: the service reads only labels (user_id, client_name, model, model_provider, location)
// and jsonPayload.metadata.* from each log entry. It stores the user's email or WIF subject
// identifier and usage totals; it never stores or logs prompts, code or responses, even when
// "Prompt and response logging" is on and the entry carries them.
//
// Zero npm dependencies: Node 20+ built-ins and Google REST APIs only.

import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const STATES = { OK: 'ok', CAPPED: 'capped', COOLDOWN: 'cooldown', CLOSED: 'closed' };
const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}$/;
const DENY_POLICY_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const WIF_POOL_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const WIF_PRINCIPAL_RE =
  /^principal:\/\/iam\.googleapis\.com\/locations\/global\/workforcePools\/([a-z0-9][a-z0-9-]{1,62})\/subject\/([^\s/\\?#]{1,127})$/;
const GOOG_PRINCIPAL_RE = /^principal:\/\/goog\/subject\/([^\s/\\?#]{1,255})$/i;
const VALID_BACKENDS = new Set(['cloud_identity_group', 'iam_deny_policy', 'auto']);
const VALID_RESET_SCOPES = new Set(['both', 'monthly', 'weekly']);
const TARGET_DENIED_PERMISSION = 'businessaicode.googleapis.com/locations.generateContent';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ADMIN_BODY_BYTES = 16 * 1024;
const WEBHOOK_TIMEOUT_MS = 4000;
const REGIONAL_PRICING_MULTIPLIER = 1.1;
const LONG_CONTEXT_THRESHOLD = 200_000;
const DEFAULT_BILLING_TIMEZONE = 'America/Los_Angeles';
const DEFAULT_CLIENT_NAME_REGEX = '^antigravity($|_)';
const ADMIN_CSRF_HEADER_VALUE = 'agy-finops';
const RATEV2_METRICS_FOR_WINDOW = [
  'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_plus_pp_weekly_regional/net_usage',
  'discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_tier_enterprise_standard_pp_weekly_regional/net_usage',
];

export const DENY_POLICY_SENTINEL_SUBJECT = '__agy-spend-cap-sentinel__';
export const DENY_POLICY_PRINCIPAL_WARN_THRESHOLD = 400;

// Built-in official Google Cloud Model Garden public list pricing fallback (Global Standard PayGo,
// USD per 1M tokens — verified 2026-12-17). Estimate only — used strictly when log metadata omits
// estimatedPaygCostUsd / actualOverageChargeUsd.
//
// Official public pricing sources (verified 2026-12-17):
//   - 1P Google models: https://cloud.google.com/model-garden/pricing
//   - 3P Partner & open MaaS models: https://cloud.google.com/model-garden/partner-models/pricing
//   - Gemini Enterprise AI developer tools overage rules: https://docs.cloud.google.com/gemini/enterprise/docs/overages
//
// Pricing rules:
//   - Thinking tokens (thoughtsTokenCount) are billed at the output token rate.
//   - cachedContentTokenCount is a subset of promptTokenCount and never double-counted.
//   - Non-global regional endpoints apply a 1.10x multiplier unless noRegionalUplift is true.
//   - CONTRACT_DISCOUNT_MULTIPLIER applies only to 1P Google models (FSP discounts are 0% on 3P models);
//     any model can still be explicitly overridden via MODEL_PRICING_JSON.
export const BUILTIN_MODEL_PRICING = Object.freeze({
  // 1P Google Gemini 4 (flat across 1M context, no >200K cliff, 1.10x regional uplift)
  // Effective Dec 1, 2026 for Carbon/Argon; prefix-matches -cyber-permissive variants.
  'gemini-4-carbon': Object.freeze({ inPer1M: 4.0, outPer1M: 20.0, cacheReadPer1M: 0.2, isThirdParty: false }),
  'gemini-4-argon': Object.freeze({ inPer1M: 4.0, outPer1M: 20.0, cacheReadPer1M: 0.2, isThirdParty: false }),
  'gemini-4-neon': Object.freeze({ inPer1M: 3.0, outPer1M: 15.0, cacheReadPer1M: 0.15, isThirdParty: false }),
  'gemini-4-hydrogen': Object.freeze({ inPer1M: 1.5, outPer1M: 7.5, cacheReadPer1M: 0.075, isThirdParty: false }),
  // 1P Google Gemini 3.x (1.10x regional uplift)
  // Standard list rate ($1.50/$7.50/$0.15) effective Jan 1, 2027 (also matches gemini-3.8-flash-cyber);
  // note: 50% promotional credit back on net spend applies through Dec 31, 2026.
  'gemini-3.8-flash': Object.freeze({ inPer1M: 1.5, outPer1M: 7.5, cacheReadPer1M: 0.15, isThirdParty: false }),
  'gemini-3.7-flash': Object.freeze({ inPer1M: 1.5, outPer1M: 7.5, cacheReadPer1M: 0.15, isThirdParty: false }),
  'gemini-3.6-flash': Object.freeze({ inPer1M: 1.5, outPer1M: 7.5, cacheReadPer1M: 0.15, isThirdParty: false }),
  'gemini-3.5-flash': Object.freeze({ inPer1M: 1.5, outPer1M: 9.0, cacheReadPer1M: 0.15, isThirdParty: false }),
  'gemini-3.5-flash-lite': Object.freeze({ inPer1M: 0.3, outPer1M: 2.5, cacheReadPer1M: 0.03, isThirdParty: false }),
  'gemini-3.1-flash-lite': Object.freeze({ inPer1M: 0.25, outPer1M: 1.5, cacheReadPer1M: 0.025, isThirdParty: false }),
  'gemini-3.1-pro': Object.freeze({
    inPer1M: 2.0,
    outPer1M: 12.0,
    cacheReadPer1M: 0.2,
    longCtxThreshold: LONG_CONTEXT_THRESHOLD,
    inLongPer1M: 4.0,
    outLongPer1M: 18.0,
    cacheReadLongPer1M: 0.4,
    isThirdParty: false,
  }),
  'gemini-3-flash': Object.freeze({ inPer1M: 0.5, outPer1M: 3.0, cacheReadPer1M: 0.05, isThirdParty: false }),
  // 1P Google Gemini 2.5 (1.10x regional uplift)
  'gemini-2.5-pro': Object.freeze({
    inPer1M: 1.25,
    outPer1M: 10.0,
    cacheReadPer1M: 0.125,
    longCtxThreshold: LONG_CONTEXT_THRESHOLD,
    inLongPer1M: 2.5,
    outLongPer1M: 15.0,
    cacheReadLongPer1M: 0.25,
    isThirdParty: false,
  }),
  'gemini-2.5-flash': Object.freeze({ inPer1M: 0.3, outPer1M: 2.5, cacheReadPer1M: 0.03, isThirdParty: false }),
  'gemini-2.5-flash-lite': Object.freeze({ inPer1M: 0.1, outPer1M: 0.4, cacheReadPer1M: 0.01, isThirdParty: false }),
  // 3P Anthropic Claude on Model Garden (always bypasses 1P pooled quota; 0% FSP discount; 1.10x regional uplift)
  // Prefix-matches -low / -medium / -high / -max reasoning effort variants.
  'claude-opus-5-5': Object.freeze({ inPer1M: 4.0, outPer1M: 20.0, cacheReadPer1M: 0.2, isThirdParty: true }),
  'claude-opus-5.5': Object.freeze({ inPer1M: 4.0, outPer1M: 20.0, cacheReadPer1M: 0.2, isThirdParty: true }),
  'claude-opus-5': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-sonnet-5-5': Object.freeze({ inPer1M: 2.0, outPer1M: 10.0, cacheReadPer1M: 0.1, isThirdParty: true }),
  'claude-sonnet-5.5': Object.freeze({ inPer1M: 2.0, outPer1M: 10.0, cacheReadPer1M: 0.1, isThirdParty: true }),
  'claude-sonnet-5': Object.freeze({ inPer1M: 2.0, outPer1M: 10.0, cacheReadPer1M: 0.2, isThirdParty: true }),
  'claude-haiku-5-5': Object.freeze({
    inPer1M: 0.1,
    outPer1M: 0.5,
    cacheReadPer1M: 0.01,
    longCtxThreshold: 100_000,
    longCtxInclusive: true,
    inLongPer1M: 0.5,
    outLongPer1M: 2.5,
    cacheReadLongPer1M: 0.05,
    isThirdParty: true,
  }),
  'claude-haiku-5.5': Object.freeze({
    inPer1M: 0.1,
    outPer1M: 0.5,
    cacheReadPer1M: 0.01,
    longCtxThreshold: 100_000,
    longCtxInclusive: true,
    inLongPer1M: 0.5,
    outLongPer1M: 2.5,
    cacheReadLongPer1M: 0.05,
    isThirdParty: true,
  }),
  'claude-fable-5-2': Object.freeze({ inPer1M: 8.0, outPer1M: 40.0, cacheReadPer1M: 0.2, isThirdParty: true }),
  'claude-fable-5.2': Object.freeze({ inPer1M: 8.0, outPer1M: 40.0, cacheReadPer1M: 0.2, isThirdParty: true }),
  'claude-fable-5-1': Object.freeze({ inPer1M: 10.0, outPer1M: 50.0, cacheReadPer1M: 0.25, isThirdParty: true }),
  'claude-fable-5.1': Object.freeze({ inPer1M: 10.0, outPer1M: 50.0, cacheReadPer1M: 0.25, isThirdParty: true }),
  'claude-fable-5': Object.freeze({ inPer1M: 10.0, outPer1M: 50.0, cacheReadPer1M: 1.0, isThirdParty: true }),
  'claude-opus-4-8': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4.8': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4-7': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4.7': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4-6': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4.6': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4-5': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-opus-4.5': Object.freeze({ inPer1M: 5.0, outPer1M: 25.0, cacheReadPer1M: 0.5, isThirdParty: true }),
  'claude-sonnet-4-6': Object.freeze({ inPer1M: 3.0, outPer1M: 15.0, cacheReadPer1M: 0.3, isThirdParty: true }),
  'claude-sonnet-4.6': Object.freeze({ inPer1M: 3.0, outPer1M: 15.0, cacheReadPer1M: 0.3, isThirdParty: true }),
  'claude-sonnet-4-5': Object.freeze({
    inPer1M: 3.0,
    outPer1M: 15.0,
    cacheReadPer1M: 0.3,
    longCtxThreshold: LONG_CONTEXT_THRESHOLD,
    longCtxInclusive: true,
    inLongPer1M: 6.0,
    outLongPer1M: 22.5,
    cacheReadLongPer1M: 0.6,
    isThirdParty: true,
  }),
  'claude-sonnet-4.5': Object.freeze({
    inPer1M: 3.0,
    outPer1M: 15.0,
    cacheReadPer1M: 0.3,
    longCtxThreshold: LONG_CONTEXT_THRESHOLD,
    longCtxInclusive: true,
    inLongPer1M: 6.0,
    outLongPer1M: 22.5,
    cacheReadLongPer1M: 0.6,
    isThirdParty: true,
  }),
  'claude-haiku-4-5': Object.freeze({ inPer1M: 1.0, outPer1M: 5.0, cacheReadPer1M: 0.1, isThirdParty: true }),
  'claude-haiku-4.5': Object.freeze({ inPer1M: 1.0, outPer1M: 5.0, cacheReadPer1M: 0.1, isThirdParty: true }),
  // 3P OpenAI Partner & Open MaaS Models on Model Garden (always bypasses 1P pooled quota; 0% FSP discount)
  'gpt-oss-120b': Object.freeze({ inPer1M: 0.09, outPer1M: 0.36, cacheReadPer1M: 0.09, noRegionalUplift: true, isThirdParty: true }),
  'gpt-oss-20b': Object.freeze({ inPer1M: 0.07, outPer1M: 0.25, cacheReadPer1M: 0.007, noRegionalUplift: true, isThirdParty: true }),
  'gpt-6.3-astra': Object.freeze({
    inPer1M: 8.0,
    outPer1M: 40.0,
    cacheReadPer1M: 0.4,
    longCtxThreshold: 272_000,
    inLongPer1M: 16.0,
    outLongPer1M: 60.0,
    cacheReadLongPer1M: 0.8,
    isThirdParty: true,
  }),
  'gpt-6-3-astra': Object.freeze({
    inPer1M: 8.0,
    outPer1M: 40.0,
    cacheReadPer1M: 0.4,
    longCtxThreshold: 272_000,
    inLongPer1M: 16.0,
    outLongPer1M: 60.0,
    cacheReadLongPer1M: 0.8,
    isThirdParty: true,
  }),
  'gpt-6.2-astra': Object.freeze({
    inPer1M: 8.0,
    outPer1M: 40.0,
    cacheReadPer1M: 0.4,
    longCtxThreshold: 272_000,
    inLongPer1M: 16.0,
    outLongPer1M: 60.0,
    cacheReadLongPer1M: 0.8,
    isThirdParty: true,
  }),
  'gpt-6-2-astra': Object.freeze({
    inPer1M: 8.0,
    outPer1M: 40.0,
    cacheReadPer1M: 0.4,
    longCtxThreshold: 272_000,
    inLongPer1M: 16.0,
    outLongPer1M: 60.0,
    cacheReadLongPer1M: 0.8,
    isThirdParty: true,
  }),
  'gpt-6.0-astra': Object.freeze({
    inPer1M: 10.0,
    outPer1M: 50.0,
    cacheReadPer1M: 1.0,
    longCtxThreshold: 272_000,
    inLongPer1M: 20.0,
    outLongPer1M: 75.0,
    cacheReadLongPer1M: 2.0,
    isThirdParty: true,
  }),
  'gpt-6-0-astra': Object.freeze({
    inPer1M: 10.0,
    outPer1M: 50.0,
    cacheReadPer1M: 1.0,
    longCtxThreshold: 272_000,
    inLongPer1M: 20.0,
    outLongPer1M: 75.0,
    cacheReadLongPer1M: 2.0,
    isThirdParty: true,
  }),
  'gpt-6.2-sol': Object.freeze({
    inPer1M: 2.0,
    outPer1M: 10.0,
    cacheReadPer1M: 0.1,
    longCtxThreshold: 272_000,
    inLongPer1M: 4.0,
    outLongPer1M: 15.0,
    cacheReadLongPer1M: 0.2,
    isThirdParty: true,
  }),
  'gpt-6-2-sol': Object.freeze({
    inPer1M: 2.0,
    outPer1M: 10.0,
    cacheReadPer1M: 0.1,
    longCtxThreshold: 272_000,
    inLongPer1M: 4.0,
    outLongPer1M: 15.0,
    cacheReadLongPer1M: 0.2,
    isThirdParty: true,
  }),
  'gpt-6.1-sol': Object.freeze({
    inPer1M: 2.0,
    outPer1M: 10.0,
    cacheReadPer1M: 0.1,
    longCtxThreshold: 272_000,
    inLongPer1M: 4.0,
    outLongPer1M: 15.0,
    cacheReadLongPer1M: 0.2,
    isThirdParty: true,
  }),
  'gpt-6-1-sol': Object.freeze({
    inPer1M: 2.0,
    outPer1M: 10.0,
    cacheReadPer1M: 0.1,
    longCtxThreshold: 272_000,
    inLongPer1M: 4.0,
    outLongPer1M: 15.0,
    cacheReadLongPer1M: 0.2,
    isThirdParty: true,
  }),
  'gpt-6.1-terra': Object.freeze({
    inPer1M: 1.0,
    outPer1M: 5.0,
    cacheReadPer1M: 0.05,
    longCtxThreshold: 272_000,
    inLongPer1M: 2.0,
    outLongPer1M: 7.5,
    cacheReadLongPer1M: 0.1,
    isThirdParty: true,
  }),
  'gpt-6-1-terra': Object.freeze({
    inPer1M: 1.0,
    outPer1M: 5.0,
    cacheReadPer1M: 0.05,
    longCtxThreshold: 272_000,
    inLongPer1M: 2.0,
    outLongPer1M: 7.5,
    cacheReadLongPer1M: 0.1,
    isThirdParty: true,
  }),
  'gpt-6.0-luna': Object.freeze({
    inPer1M: 0.1,
    outPer1M: 0.5,
    cacheReadPer1M: 0.01,
    longCtxThreshold: 272_000,
    inLongPer1M: 0.2,
    outLongPer1M: 0.75,
    cacheReadLongPer1M: 0.02,
    isThirdParty: true,
  }),
  'gpt-6-0-luna': Object.freeze({
    inPer1M: 0.1,
    outPer1M: 0.5,
    cacheReadPer1M: 0.01,
    longCtxThreshold: 272_000,
    inLongPer1M: 0.2,
    outLongPer1M: 0.75,
    cacheReadLongPer1M: 0.02,
    isThirdParty: true,
  }),
});

function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function getDatePartsInTimezone(tsMs, timeZone = DEFAULT_BILLING_TIMEZONE) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_BILLING_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(tsMs));
  const out = {};
  for (const p of parts) {
    if (p.type === 'year' || p.type === 'month' || p.type === 'day') out[p.type] = p.value;
  }
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    ym: `${out.year}-${out.month}`,
    ymd: `${out.year}-${out.month}-${out.day}`,
  };
}

// DST-aware billing month formatter (defaults to America/Los_Angeles to match Cloud Billing 00:00 PT reset).
export function formatBillingMonth(tsMs, timeZone = DEFAULT_BILLING_TIMEZONE) {
  return getDatePartsInTimezone(tsMs, timeZone).ym;
}

// Computes the active 7-day week bucket key. If a ratev2 window_start_time anchor (epoch seconds)
// is provided, aligns strictly to that floating 7-day cycle; otherwise uses Monday-anchored calendar
// weeks in the configured billing timezone (DST-aware).
export function formatBillingWeekKey(tsMs, timeZone = DEFAULT_BILLING_TIMEZONE, anchorStartSec = 0) {
  const anchor = Number(anchorStartSec);
  if (Number.isFinite(anchor) && anchor > 0) {
    const periodSec = 7 * 86400;
    const tsSec = Math.floor(tsMs / 1000);
    const k = Math.floor((tsSec - anchor) / periodSec);
    const startSec = anchor + k * periodSec;
    return `w_${startSec}`;
  }
  const { year, month, day } = getDatePartsInTimezone(tsMs, timeZone);
  const utcDay = new Date(Date.UTC(year, month - 1, day));
  const dow = utcDay.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = (dow + 6) % 7;
  utcDay.setUTCDate(utcDay.getUTCDate() - offsetToMonday);
  return `w_${utcDay.toISOString().slice(0, 10).replace(/-/g, '')}`;
}

export function normalizeModelName(rawModel) {
  let s = String(rawModel || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('/models/')) s = s.split('/models/').pop() || s;
  else if (s.startsWith('models/')) s = s.slice('models/'.length);
  if (s.includes('@')) s = s.split('@')[0];
  return s.trim();
}

export function isThirdPartyModel(modelName, modelProvider = '') {
  const m = normalizeModelName(modelName);
  const prov = String(modelProvider || '').trim().toLowerCase();
  if (/^(?:claude|anthropic|gpt|openai|o1|o3|o4|llama|mistral|deepseek)(?:[-_./]|$)/.test(m)) return true;
  if (prov && prov !== 'google' && prov !== 'vertex' && prov !== 'google_cloud' && prov !== '1p') return true;
  return false;
}

function lookupModelPricing(modelName, overrides = null) {
  const m = normalizeModelName(modelName);
  if (!m) return null;
  const search = (table) => {
    if (!table || typeof table !== 'object') return null;
    if (table[m]) return table[m];
    let bestKey = '';
    for (const key of Object.keys(table)) {
      const k = key.toLowerCase();
      if (m === k || m.startsWith(`${k}-`) || m.startsWith(`${k}.`) || m.startsWith(`${k}_`)) {
        if (k.length > bestKey.length) bestKey = key;
      }
    }
    return bestKey ? table[bestKey] : null;
  };
  return search(overrides) || search(BUILTIN_MODEL_PRICING);
}

// Estimates pay-as-you-go USD strictly from model + token counts (used when log metadata omits
// estimatedPaygCostUsd / actualOverageChargeUsd). Thinking tokens are priced at output rate;
// cachedContentTokenCount is a subset of promptTokenCount; non-global regions apply 1.10x unless
// rate.noRegionalUplift is true; CONTRACT_DISCOUNT_MULTIPLIER applies strictly to 1P models.
export function estimateCostFromTokenRateCard(entry, cfg = {}) {
  const meta = entry?.jsonPayload?.metadata || {};
  const model = normalizeModelName(entry?.labels?.model || meta.model || meta.modelVersion || '');
  const rate = lookupModelPricing(model, cfg.modelPricingOverrides);
  if (!rate) return null;

  const promptTokens = toNum(meta.promptTokenCount) ?? toNum(meta.inputTokenCount);
  const cachedTokensRaw = toNum(meta.cachedContentTokenCount) ?? 0;
  const candidatesTokens = toNum(meta.candidatesTokenCount) ?? toNum(meta.outputTokenCount);
  const thoughtsTokens = toNum(meta.thoughtsTokenCount) ?? 0;

  if (promptTokens === null && candidatesTokens === null && thoughtsTokens === 0) return null;

  const prompt = promptTokens ?? 0;
  const cached = Math.min(prompt, cachedTokensRaw);
  const uncachedPrompt = Math.max(0, prompt - cached);
  const outputBillable = (candidatesTokens ?? 0) + thoughtsTokens;

  const useLong = Boolean(
    rate.longCtxThreshold &&
      (rate.longCtxInclusive ? prompt >= rate.longCtxThreshold : prompt > rate.longCtxThreshold),
  );
  const inPer1M = useLong && Number.isFinite(rate.inLongPer1M) ? rate.inLongPer1M : rate.inPer1M;
  const outPer1M = useLong && Number.isFinite(rate.outLongPer1M) ? rate.outLongPer1M : rate.outPer1M;
  const cacheReadPer1M = useLong && Number.isFinite(rate.cacheReadLongPer1M)
    ? rate.cacheReadLongPer1M
    : Number.isFinite(rate.cacheReadPer1M)
      ? rate.cacheReadPer1M
      : inPer1M;

  const region = String(entry?.resource?.labels?.location || entry?.labels?.location || meta.location || 'global')
    .trim()
    .toLowerCase();
  const regionalMultiplier =
    !rate.noRegionalUplift && region && region !== 'global' ? REGIONAL_PRICING_MULTIPLIER : 1.0;
  const thirdParty = Boolean(rate.isThirdParty || isThirdPartyModel(model, entry?.labels?.model_provider));
  const discountMultiplier =
    !thirdParty && Number.isFinite(cfg.contractDiscountMultiplier) && cfg.contractDiscountMultiplier > 0
      ? cfg.contractDiscountMultiplier
      : 1.0;

  const rawUsd =
    (uncachedPrompt * inPer1M + cached * cacheReadPer1M + outputBillable * outPer1M) / 1_000_000;
  const usd = rawUsd * regionalMultiplier * discountMultiplier;
  return {
    usd: Number(usd.toFixed(8)),
    model,
    longContext: useLong,
    regionalMultiplier,
    discountMultiplier,
    isThirdParty: thirdParty,
  };
}

function isDisallowedWebhookHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h === 'metadata' ||
    h === 'metadata.google.internal' ||
    h === 'metadata.goog' ||
    h.endsWith('.internal') ||
    h.endsWith('.local') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (h.includes(':')) {
    if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('::ffff:')) return true;
  }
  return false;
}

export function validateWebhookUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, url: '' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'ALERT_WEBHOOK_URL must be a valid https:// URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'ALERT_WEBHOOK_URL must use https://' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'ALERT_WEBHOOK_URL must not contain embedded credentials' };
  }
  if (isDisallowedWebhookHost(parsed.hostname)) {
    return { ok: false, error: 'ALERT_WEBHOOK_URL cannot target loopback, private IP, or metadata hosts' };
  }
  return { ok: true, url: parsed.toString() };
}

function safeWifDocKey(poolId, subject) {
  const safeSubj = String(subject)
    .toLowerCase()
    .replace(/[^a-z0-9.@_+-]/g, (ch) => `~${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)
    .replace(/\.{2,}/g, (m) => m.split('').map(() => '~2e').join(''));
  return `wif_${String(poolId).toLowerCase()}_${safeSubj}`;
}

export function parseUserPrincipal(rawUser) {
  if (typeof rawUser !== 'string') return null;
  const trimmed = rawUser.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;

  const wifMatch = trimmed.match(WIF_PRINCIPAL_RE);
  if (wifMatch) {
    const poolId = wifMatch[1];
    const subject = wifMatch[2];
    if (!subject || subject === '.' || subject.includes('..')) return null;
    const lowerSubj = subject.toLowerCase();
    const email = EMAIL_RE.test(lowerSubj) ? lowerSubj : '';
    const display = email || subject;
    return {
      kind: 'wif',
      principal: `principal://iam.googleapis.com/locations/global/workforcePools/${poolId}/subject/${subject}`,
      poolId,
      subject,
      email,
      display,
      docKey: safeWifDocKey(poolId, subject),
    };
  }

  const googPrincipalMatch = trimmed.match(GOOG_PRINCIPAL_RE);
  if (googPrincipalMatch) {
    const email = googPrincipalMatch[1].toLowerCase();
    if (!EMAIL_RE.test(email)) return null;
    return {
      kind: 'google',
      principal: `principal://goog/subject/${email}`,
      poolId: null,
      subject: email,
      email,
      display: email,
      docKey: email,
    };
  }

  if (trimmed.toLowerCase().startsWith('principal://') || trimmed.toLowerCase().startsWith('principalset://')) {
    return null;
  }

  const email = trimmed.replace(/^[a-zA-Z]+:/, '').toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  return {
    kind: 'google',
    principal: `principal://goog/subject/${email}`,
    poolId: null,
    subject: email,
    email,
    display: email,
    docKey: email,
  };
}

function stripIapIssuerForPrincipal(raw) {
  return String(raw || '').trim().replace(/^[a-z0-9.-]+:(?=principal:\/\/)/i, '');
}

export function extractIapUserEmail(headers = {}) {
  const raw = headers['x-goog-authenticated-user-email'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes(',') || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;

  const maybePrincipal = stripIapIssuerForPrincipal(trimmed);
  if (maybePrincipal.toLowerCase().startsWith('principal://')) {
    const parsed = parseUserPrincipal(maybePrincipal);
    if (!parsed) return null;
    return parsed.kind === 'wif' ? parsed.principal : parsed.email;
  }

  const email = trimmed.replace(/^[a-z0-9.-]+:/i, '').toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

function extractOptionalIapWifId(headers = {}) {
  const raw = headers['x-goog-authenticated-user-id'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes(',') || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;
  const candidate = stripIapIssuerForPrincipal(trimmed);
  if (!candidate.toLowerCase().startsWith('principal://')) return null;
  const parsed = parseUserPrincipal(candidate);
  return parsed && parsed.kind === 'wif' ? parsed : null;
}

function parseModelPricingJson(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, overrides: null };
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'MODEL_PRICING_JSON must be valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'MODEL_PRICING_JSON must be a JSON object mapping model names to rates' };
  }
  const overrides = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = normalizeModelName(k);
    if (!key || !v || typeof v !== 'object') {
      return { ok: false, error: `MODEL_PRICING_JSON has invalid entry for ${k}` };
    }
    const inPer1M = Number(v.inPer1M);
    const outPer1M = Number(v.outPer1M);
    if (!Number.isFinite(inPer1M) || inPer1M < 0 || !Number.isFinite(outPer1M) || outPer1M < 0) {
      return { ok: false, error: `MODEL_PRICING_JSON rates for ${k} must be non-negative numbers` };
    }
    const entry = {
      inPer1M,
      outPer1M,
      isThirdParty: Boolean(v.isThirdParty),
      longCtxInclusive: Boolean(v.longCtxInclusive),
      noRegionalUplift: Boolean(v.noRegionalUplift),
    };
    if (v.cacheReadPer1M !== undefined) {
      const cr = Number(v.cacheReadPer1M);
      if (!Number.isFinite(cr) || cr < 0) return { ok: false, error: `MODEL_PRICING_JSON cacheReadPer1M invalid for ${k}` };
      entry.cacheReadPer1M = cr;
    }
    if (v.longCtxThreshold !== undefined) {
      const th = Number(v.longCtxThreshold);
      if (!Number.isFinite(th) || th < 0) return { ok: false, error: `MODEL_PRICING_JSON longCtxThreshold invalid for ${k}` };
      entry.longCtxThreshold = th;
    }
    if (v.inLongPer1M !== undefined) {
      const il = Number(v.inLongPer1M);
      if (!Number.isFinite(il) || il < 0) return { ok: false, error: `MODEL_PRICING_JSON inLongPer1M invalid for ${k}` };
      entry.inLongPer1M = il;
    }
    if (v.outLongPer1M !== undefined) {
      const ol = Number(v.outLongPer1M);
      if (!Number.isFinite(ol) || ol < 0) return { ok: false, error: `MODEL_PRICING_JSON outLongPer1M invalid for ${k}` };
      entry.outLongPer1M = ol;
    }
    if (v.cacheReadLongPer1M !== undefined) {
      const crl = Number(v.cacheReadLongPer1M);
      if (!Number.isFinite(crl) || crl < 0) return { ok: false, error: `MODEL_PRICING_JSON cacheReadLongPer1M invalid for ${k}` };
      entry.cacheReadLongPer1M = crl;
    }
    overrides[key] = entry;
  }
  return { ok: true, overrides };
}

export function loadConfig(env = process.env) {
  const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
  const webhookCheck = validateWebhookUrl(env.ALERT_WEBHOOK_URL || '');
  const pricingCheck = parseModelPricingJson(env.MODEL_PRICING_JSON || '');
  const itContactEmail = String(env.IT_CONTACT_EMAIL || '').trim().toLowerCase();
  const enforcementBackend = String(env.ENFORCEMENT_BACKEND || 'cloud_identity_group').trim().toLowerCase();
  const denyPolicyId = String(env.DENY_POLICY_ID || 'agy-spend-cap-deny').trim();
  const wifPoolId = String(env.WIF_POOL_ID || '').trim().toLowerCase();
  const billingTimezone = String(env.BILLING_TIMEZONE || DEFAULT_BILLING_TIMEZONE).trim();
  const clientNameRegexSource =
    env.CLIENT_NAME_REGEX === undefined || env.CLIENT_NAME_REGEX === ''
      ? DEFAULT_CLIENT_NAME_REGEX
      : String(env.CLIENT_NAME_REGEX);
  const allowEmptyClientName = String(env.ALLOW_EMPTY_CLIENT_NAME ?? 'true').trim().toLowerCase() !== 'false';

  let clientNameRegex = null;
  let clientRegexError = '';
  if (clientNameRegexSource.length > 200) {
    clientRegexError = 'CLIENT_NAME_REGEX must be 200 characters or fewer';
  } else {
    try {
      clientNameRegex = new RegExp(clientNameRegexSource, 'i');
    } catch {
      clientRegexError = 'CLIENT_NAME_REGEX must be a valid regular expression';
    }
  }

  const rawAdmins = (env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const adminEmails = new Set();
  const invalidAdmins = [];
  for (const rawAdmin of rawAdmins) {
    const parsedAdmin = parseUserPrincipal(rawAdmin);
    if (!parsedAdmin) {
      invalidAdmins.push(rawAdmin);
    } else {
      adminEmails.add(parsedAdmin.kind === 'wif' ? parsedAdmin.principal.toLowerCase() : parsedAdmin.email.toLowerCase());
      if (parsedAdmin.email) adminEmails.add(parsedAdmin.email.toLowerCase());
    }
  }

  const cfg = {
    projectId: env.PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '',
    database: env.FIRESTORE_DB || 'agy-spend-caps',
    groupEmail: (env.CAP_GROUP_EMAIL || '').trim().toLowerCase(),
    enforcementBackend,
    denyPolicyId,
    wifPoolId,
    billingTimezone,
    clientNameRegexSource,
    clientNameRegex,
    allowEmptyClientName,
    monthlyCapUsd: num(env.MONTHLY_CAP_USD, NaN),
    weeklyQuotaCapUsd: num(env.WEEKLY_QUOTA_CAP_USD, 0),
    weeklyWindowAnchorSec: num(env.WEEKLY_WINDOW_ANCHOR_EPOCH_SEC, 0),
    velocityCapUsd: num(env.VELOCITY_CAP_USD, 0),
    velocityWindowMin: num(env.VELOCITY_WINDOW_MIN, 5),
    cooldownMin: num(env.COOLDOWN_MIN, 60),
    costBasis: env.COST_BASIS === 'overage' ? 'overage' : 'estimated',
    contractDiscountMultiplier: num(env.CONTRACT_DISCOUNT_MULTIPLIER, 1.0),
    modelPricingOverrides: pricingCheck.ok ? pricingCheck.overrides : null,
    fallbackUsdPerMillionWtu: num(env.FALLBACK_USD_PER_MILLION_WTU, null),
    enforce: env.ENFORCEMENT_MODE === 'enforce',
    exempt: new Set((env.EXEMPT_USERS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)),
    adminEmails,
    alertWebhookUrl: webhookCheck.ok ? webhookCheck.url : '',
    itContactEmail,
  };
  const errors = [];
  if (!cfg.projectId) errors.push('PROJECT_ID is required');
  if (!VALID_BACKENDS.has(cfg.enforcementBackend)) {
    errors.push('ENFORCEMENT_BACKEND must be cloud_identity_group, iam_deny_policy, or auto');
  }
  const needsGroup = cfg.enforcementBackend === 'cloud_identity_group' || cfg.enforcementBackend === 'auto';
  if (needsGroup && !EMAIL_RE.test(cfg.groupEmail)) {
    errors.push('CAP_GROUP_EMAIL must be a group email');
  } else if (cfg.groupEmail && !EMAIL_RE.test(cfg.groupEmail)) {
    errors.push('CAP_GROUP_EMAIL must be a group email');
  }
  if (!DENY_POLICY_ID_RE.test(cfg.denyPolicyId)) {
    errors.push('DENY_POLICY_ID must be a valid IAM deny policy ID');
  }
  if (cfg.wifPoolId && !WIF_POOL_ID_RE.test(cfg.wifPoolId)) {
    errors.push('WIF_POOL_ID must be a valid workforce pool ID');
  }
  if (!isValidTimeZone(cfg.billingTimezone)) {
    errors.push('BILLING_TIMEZONE must be a valid IANA time zone (for example America/Los_Angeles)');
  }
  if (clientRegexError) errors.push(clientRegexError);
  if (!(cfg.monthlyCapUsd > 0)) errors.push('MONTHLY_CAP_USD must be a positive number');
  for (const k of ['weeklyQuotaCapUsd', 'weeklyWindowAnchorSec', 'velocityCapUsd', 'velocityWindowMin', 'cooldownMin']) {
    if (!(cfg[k] >= 0)) errors.push(`${k} must be zero or a positive number`);
  }
  if (!(cfg.contractDiscountMultiplier > 0 && cfg.contractDiscountMultiplier <= 10)) {
    errors.push('CONTRACT_DISCOUNT_MULTIPLIER must be a positive number (for example 1.0 or 0.85)');
  }
  if (!pricingCheck.ok) errors.push(pricingCheck.error);
  if (!webhookCheck.ok) errors.push(webhookCheck.error);
  if (itContactEmail && !EMAIL_RE.test(itContactEmail)) {
    errors.push('IT_CONTACT_EMAIL must be a valid email address');
  }
  if (invalidAdmins.length > 0) {
    errors.push('ADMIN_EMAILS contains an invalid email or WIF principal');
  }
  return { cfg, errors };
}

const toNum = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Turns one Cloud Logging entry into the numbers we meter. Returns {skip} for
// anything that is not a usable Antigravity inference_response entry for this project.
export function parseLogEntry(entry, cfg, opts = {}) {
  if (!entry || typeof entry !== 'object') return { skip: 'not_an_entry' };
  const expected = `projects/${cfg.projectId}/logs/businessaicode.googleapis.com%2Finference_response`;
  if (entry.logName !== expected) return { skip: 'other_log' };
  const insertId = typeof entry.insertId === 'string' ? entry.insertId : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(insertId)) return { skip: 'bad_insert_id' };

  // Client filter: isolate Antigravity traffic from Android Studio / GE web app businessaicode calls.
  const rawClient = typeof entry.labels?.client_name === 'string' ? entry.labels.client_name.trim() : '';
  const clientRe = cfg.clientNameRegex || new RegExp(DEFAULT_CLIENT_NAME_REGEX, 'i');
  if (rawClient) {
    if (!clientRe.test(rawClient)) return { skip: 'non_agy_client' };
  } else if (cfg.allowEmptyClientName === false) {
    return { skip: 'non_agy_client' };
  }

  const principalInfo = parseUserPrincipal(entry.labels?.user_id);
  if (!principalInfo) return { skip: 'unattributed_user' };

  const meta = entry.jsonPayload?.metadata || {};
  const wtu = toNum(meta.quotaUnitsConsumedWtu);
  const estimated = toNum(meta.estimatedPaygCostUsd);
  const overage = toNum(meta.actualOverageChargeUsd);
  const quotaType = String(meta.quotaType || '').trim().toUpperCase();
  const model = normalizeModelName(entry.labels?.model || meta.model || meta.modelVersion || '');
  const thirdParty = isThirdPartyModel(model, entry.labels?.model_provider);

  let usd = 0;
  let priced = true;
  let pricingSource = 'estimated_payg';

  if (quotaType === 'NOOP_QUOTA') {
    usd = 0;
    priced = true;
    pricingSource = 'noop_quota';
  } else if (cfg.costBasis === 'overage') {
    if (overage !== null) {
      usd = overage;
      pricingSource = 'actual_overage';
    } else if (quotaType === 'OVERAGE_QUOTA' || thirdParty) {
      if (estimated !== null) {
        usd = estimated;
        pricingSource = 'estimated_payg';
      } else {
        const card = estimateCostFromTokenRateCard(entry, cfg);
        if (card !== null) {
          usd = card.usd;
          pricingSource = 'token_rate_card';
        } else {
          usd = 0;
          priced = false;
          pricingSource = 'unpriced';
        }
      }
    } else {
      usd = 0;
      pricingSource = 'in_quota_zero_overage';
    }
  } else if (estimated !== null) {
    usd = estimated;
    pricingSource = 'estimated_payg';
  } else if (overage !== null) {
    usd = overage;
    pricingSource = 'actual_overage';
  } else {
    const card = estimateCostFromTokenRateCard(entry, cfg);
    if (card !== null) {
      usd = card.usd;
      pricingSource = 'token_rate_card';
    } else if (cfg.fallbackUsdPerMillionWtu !== null && wtu !== null) {
      usd = (wtu / 1e6) * cfg.fallbackUsdPerMillionWtu;
      pricingSource = 'wtu_fallback';
    } else {
      usd = 0;
      priced = false;
      pricingSource = 'unpriced';
    }
  }

  let inQuotaUsd = 0;
  let overageUsd = 0;
  let thirdPartyUsd = 0;
  if (quotaType === 'NOOP_QUOTA') {
    inQuotaUsd = 0;
    overageUsd = 0;
    thirdPartyUsd = 0;
  } else if (thirdParty) {
    overageUsd = usd;
    thirdPartyUsd = usd;
  } else if (quotaType === 'OVERAGE_QUOTA') {
    overageUsd = usd;
  } else {
    inQuotaUsd = usd;
  }

  const ts = Date.parse(entry.timestamp || '') || Date.now();
  const tz = cfg.billingTimezone || DEFAULT_BILLING_TIMEZONE;
  const anchorSec = opts.weeklyAnchorSec ?? cfg.weeklyWindowAnchorSec ?? 0;
  const promptTokens = toNum(meta.promptTokenCount) ?? toNum(meta.inputTokenCount) ?? 0;
  const candidatesTokens = toNum(meta.candidatesTokenCount) ?? toNum(meta.outputTokenCount) ?? 0;
  const thoughtsTokens = toNum(meta.thoughtsTokenCount) ?? 0;
  const totalTokens = toNum(meta.totalTokenCount) ?? (promptTokens + candidatesTokens + thoughtsTokens);

  return {
    insertId,
    email: principalInfo.display,
    docKey: principalInfo.docKey,
    principal: principalInfo.principal,
    principalKind: principalInfo.kind,
    poolId: principalInfo.poolId,
    clientName: rawClient,
    model,
    isThirdParty: thirdParty,
    quotaType: quotaType || (thirdParty ? 'OVERAGE_QUOTA' : 'REGULAR_QUOTA'),
    usd,
    inQuotaUsd,
    overageUsd,
    thirdPartyUsd,
    priced,
    pricingSource,
    wtu: Math.round(wtu ?? 0),
    tokens: Math.round(totalTokens),
    month: formatBillingMonth(ts, tz),
    weekKey: formatBillingWeekKey(ts, tz, anchorSec),
  };
}

// Decides what to do with a user after their totals changed. Pure function.
// Supports both monthly effective spend (post cycle-scoped reset offset), optional weekly
// in-quota cap, and 5-minute velocity runaway-loop cooldown.
export function evaluate(
  {
    usd,
    prevUsd,
    effectiveUsd,
    prevEffectiveUsd,
    weeklyUsd = 0,
    windowUsd = 0,
    state,
    capUsd,
    weeklyCapUsd = 0,
    exempt = false,
  },
  cfg,
) {
  const out = { action: 'none', newAlerts: [] };
  if (exempt) return out;
  const eff = effectiveUsd !== undefined ? effectiveUsd : usd;
  const prevEff = prevEffectiveUsd !== undefined ? prevEffectiveUsd : prevUsd;
  for (const pct of [50, 80]) {
    const line = (capUsd * pct) / 100;
    if (prevEff < line && eff >= line) out.newAlerts.push(pct);
  }
  if (eff >= capUsd) {
    if (state !== STATES.CAPPED) {
      out.action = 'cap';
      out.capReason = 'monthly';
    }
  } else if (weeklyCapUsd > 0 && weeklyUsd >= weeklyCapUsd) {
    if (state !== STATES.CAPPED) {
      out.action = 'cap';
      out.capReason = 'weekly';
    }
  } else if (cfg.velocityCapUsd > 0 && windowUsd >= cfg.velocityCapUsd && (state || STATES.OK) === STATES.OK) {
    out.action = 'cooldown';
    out.capReason = 'cooldown';
  }
  return out;
}

function log(severity, event, fields = {}) {
  // Structured log line. Never pass log-entry payloads in here.
  process.stdout.write(JSON.stringify({ severity, event, ...fields }) + '\n');
}

export async function sendAlertWebhook(cfg, alert, fetchImpl = fetch) {
  if (!cfg || !cfg.alertWebhookUrl) return { sent: false, reason: 'unconfigured' };
  const check = validateWebhookUrl(cfg.alertWebhookUrl);
  if (!check.ok || !check.url) {
    log('WARNING', 'alert_webhook_rejected', { error: check.error || 'invalid_url' });
    return { sent: false, reason: 'invalid_url' };
  }
  const payload = {
    event: String(alert.event || 'spend_alert'),
    user: String(alert.user || ''),
    percent: Number(alert.percent) || 0,
    monthlyCapUsd: Number(alert.monthlyCapUsd) || 0,
    mode: cfg.enforce ? 'enforce' : 'monitor',
    ...(cfg.itContactEmail ? { itContactEmail: cfg.itContactEmail } : {}),
  };
  try {
    const res = await fetchImpl(check.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (!res || !res.ok) {
      const code = res ? res.status : 'unknown';
      log('WARNING', 'alert_webhook_failed', { alertEvent: payload.event, user: payload.user, status: code });
      return { sent: false, status: code };
    }
    return { sent: true, status: res.status };
  } catch (err) {
    log('WARNING', 'alert_webhook_failed', {
      alertEvent: payload.event,
      user: payload.user,
      error: String((err && err.message) || err),
    });
    return { sent: false, error: String((err && err.message) || err) };
  }
}

// ---- Google API helpers (metadata-server token, REST) ----

let tokenCache = { value: '', expiresAt: 0 };
async function accessToken() {
  if (tokenCache.value && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.value;
  const res = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' },
  });
  if (!res.ok) throw new Error(`metadata token HTTP ${res.status}`);
  const body = await res.json();
  tokenCache = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return tokenCache.value;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
  return { status: res.status, ok: res.ok, json };
}

// Best-effort read of Cloud Monitoring ratev2 window_start_time so optional WEEKLY_QUOTA_CAP_USD
// aligns with the project's live floating 7-day WTU reset clock when available.
export async function fetchRatev2WindowAnchor(projectId, nowMs = Date.now(), apiImpl = api) {
  const startIso = new Date(nowMs - 7 * 86400 * 1000).toISOString();
  const endIso = new Date(nowMs).toISOString();
  let best = null;
  for (const metricType of RATEV2_METRICS_FOR_WINDOW) {
    const qs = new URLSearchParams({
      filter: `metric.type="${metricType}"`,
      'interval.startTime': startIso,
      'interval.endTime': endIso,
      'aggregation.alignmentPeriod': '3600s',
      'aggregation.perSeriesAligner': 'ALIGN_MAX',
    });
    const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries?${qs.toString()}`;
    try {
      const res = await apiImpl('GET', url);
      if (!res || !res.ok || !Array.isArray(res.json?.timeSeries)) continue;
      for (const s of res.json.timeSeries) {
        const wst = Number(s?.metric?.labels?.window_start_time || 0);
        if (!Number.isFinite(wst) || wst <= 0) continue;
        const resetMs = (wst + 7 * 86400) * 1000;
        if (resetMs <= nowMs) continue;
        const pt = Array.isArray(s.points) && s.points[0] ? s.points[0] : null;
        const val = Number(pt?.value?.int64Value ?? pt?.value?.doubleValue ?? 0);
        if (!best || val > best.netUsage || (val === best.netUsage && wst > best.windowStartSec)) {
          best = {
            windowStartSec: wst,
            windowStartAt: new Date(wst * 1000).toISOString(),
            windowResetAt: new Date(resetMs).toISOString(),
            netUsage: val,
          };
        }
      }
    } catch {
      // Best-effort; fall back cleanly to configured anchor or Monday-anchored billing week.
    }
  }
  return best;
}

const fsVal = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  return { stringValue: String(v) };
};
const fsDecode = (v) => {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) return fsDecodeFields(v.mapValue.fields || {});
  return undefined;
};
const fsDecodeFields = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fsDecode(v)]));

function makeStore(cfg) {
  const root = `projects/${cfg.projectId}/databases/${cfg.database}/documents`;
  const base = `https://firestore.googleapis.com/v1/${root}`;
  const docUrl = (coll, id) => `${base}/${coll}/${encodeURIComponent(id)}`;
  return {
    // Adds one call to the user's month. Returns null when the entry was already counted.
    async addUsage(u, nowMinute) {
      const docKey = u.docKey || u.email;
      const usageName = `${root}/usage/${u.month}_${docKey}`;
      const inQuotaUsd = Number(u.inQuotaUsd ?? u.usd ?? 0);
      const overageUsd = Number(u.overageUsd ?? 0);
      const thirdPartyUsd = Number(u.thirdPartyUsd ?? 0);
      const weekKey = u.weekKey || formatBillingWeekKey(Date.now(), cfg.billingTimezone || DEFAULT_BILLING_TIMEZONE);
      const transforms = [
        { fieldPath: 'usd', increment: { doubleValue: u.usd } },
        { fieldPath: 'inQuotaUsd', increment: { doubleValue: inQuotaUsd } },
        { fieldPath: 'overageUsd', increment: { doubleValue: overageUsd } },
        { fieldPath: 'thirdPartyUsd', increment: { doubleValue: thirdPartyUsd } },
        { fieldPath: `wk.${weekKey}`, increment: { doubleValue: inQuotaUsd } },
        { fieldPath: 'wtu', increment: { integerValue: String(u.wtu) } },
        { fieldPath: 'tokens', increment: { integerValue: String(u.tokens) } },
        { fieldPath: 'calls', increment: { integerValue: '1' } },
        { fieldPath: 'unpricedCalls', increment: { integerValue: u.priced ? '0' : '1' } },
        { fieldPath: `vb.m${nowMinute}`, increment: { doubleValue: u.usd } },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];
      const baseFields = {
        user: fsVal(u.email),
        month: fsVal(u.month),
        weekKey: fsVal(weekKey),
        docKey: fsVal(docKey),
        principal: fsVal(u.principal || `principal://goog/subject/${u.email}`),
        principalKind: fsVal(u.principalKind || 'google'),
      };
      const res = await api('POST', `${base}:commit`, {
        writes: [
          {
            update: { name: `${root}/seen/${u.insertId}`, fields: { expireAt: fsVal(new Date(Date.now() + 86_400_000)) } },
            currentDocument: { exists: false },
          },
          {
            update: { name: usageName, fields: baseFields },
            updateMask: { fieldPaths: ['user', 'month', 'weekKey', 'docKey', 'principal', 'principalKind'] },
            updateTransforms: transforms,
          },
        ],
      });
      if (res.status === 409) return null;
      if (!res.ok) throw new Error(`firestore commit HTTP ${res.status}`);
      return fsDecode(res.json?.writeResults?.[1]?.transformResults?.[0]) ?? u.usd;
    },
    async get(coll, id) {
      const res = await api('GET', docUrl(coll, id));
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`firestore get HTTP ${res.status}`);
      return fsDecodeFields(res.json.fields || {});
    },
    // Sets the given fields; a value of undefined deletes that field.
    async patch(coll, id, fields) {
      const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
      const body = { fields: {} };
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined) continue;
        const parts = k.split('.');
        let node = body.fields;
        for (const p of parts.slice(0, -1)) {
          node[p] ??= { mapValue: { fields: {} } };
          node = node[p].mapValue.fields;
        }
        node[parts.at(-1)] = fsVal(v);
      }
      const res = await api('PATCH', `${docUrl(coll, id)}?${mask}`, body);
      if (!res.ok) throw new Error(`firestore patch HTTP ${res.status}`);
    },
    // Append-only immutable audit log entry (currentDocument.exists = false prevents overwrite).
    async createAuditLog(id, fields) {
      const docFields = {};
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) docFields[k] = fsVal(v);
      }
      const res = await api('POST', `${base}:commit`, {
        writes: [
          {
            update: { name: `${root}/audit_log/${id}`, fields: docFields },
            currentDocument: { exists: false },
          },
        ],
      });
      if (!res.ok) throw new Error(`firestore audit_log commit HTTP ${res.status}`);
      return id;
    },
    async blockedDocs() {
      const res = await api('POST', `${base}:runQuery`, {
        structuredQuery: {
          from: [{ collectionId: 'usage' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'state' },
              op: 'IN',
              value: { arrayValue: { values: [fsVal(STATES.CAPPED), fsVal(STATES.COOLDOWN)] } },
            },
          },
          limit: 1000,
        },
      });
      if (!res.ok) throw new Error(`firestore query HTTP ${res.status}`);
      return (res.json || []).filter((r) => r.document).map((r) => fsDecodeFields(r.document.fields || {}));
    },
  };
}

function makeGroup(cfg) {
  const ci = 'https://cloudidentity.googleapis.com/v1';
  let groupName = '';
  const group = async () => {
    if (groupName) return groupName;
    const res = await api('GET', `${ci}/groups:lookup?groupKey.id=${encodeURIComponent(cfg.groupEmail)}`);
    if (!res.ok || !res.json?.name) throw new Error(`group lookup HTTP ${res.status}`);
    groupName = res.json.name;
    return groupName;
  };
  return {
    async add(email) {
      const res = await api('POST', `${ci}/${await group()}/memberships`, {
        preferredMemberKey: { id: email },
        roles: [{ name: 'MEMBER' }],
      });
      if (!res.ok && res.status !== 409) throw new Error(`group add HTTP ${res.status}`);
    },
    async remove(email) {
      const look = await api('GET', `${ci}/${await group()}/memberships:lookup?memberKey.id=${encodeURIComponent(email)}`);
      if (look.status === 404 || look.status === 403) return;
      if (!look.ok || !look.json?.name) throw new Error(`membership lookup HTTP ${look.status}`);
      const res = await api('DELETE', `${ci}/${look.json.name}`);
      if (!res.ok && res.status !== 404) throw new Error(`group remove HTTP ${res.status}`);
    },
    async members() {
      const out = [];
      let pageToken = '';
      do {
        const q = `view=FULL&pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const res = await api('GET', `${ci}/${await group()}/memberships?${q}`);
        if (!res.ok) throw new Error(`group list HTTP ${res.status}`);
        for (const m of res.json?.memberships || []) {
          const roles = (m.roles || []).map((r) => r.name);
          const id = (m.preferredMemberKey?.id || '').toLowerCase();
          if (id && !roles.includes('OWNER') && !roles.includes('MANAGER')) out.push(id);
        }
        pageToken = res.json?.nextPageToken || '';
      } while (pageToken);
      return out;
    },
  };
}

function defaultSentinelPrincipal(cfg) {
  if (cfg.groupEmail) return `principalSet://goog/group/${cfg.groupEmail}`;
  if (cfg.wifPoolId) {
    return `principal://iam.googleapis.com/locations/global/workforcePools/${cfg.wifPoolId}/subject/${DENY_POLICY_SENTINEL_SUBJECT}`;
  }
  return `principal://goog/subject/${DENY_POLICY_SENTINEL_SUBJECT}@invalid.local`;
}

function isSentinelPrincipal(principal) {
  const s = String(principal || '').trim();
  if (!s) return true;
  if (s.startsWith('principalSet://')) return true;
  if (s.endsWith(`/subject/${DENY_POLICY_SENTINEL_SUBJECT}`)) return true;
  if (s.toLowerCase() === `principal://goog/subject/${DENY_POLICY_SENTINEL_SUBJECT}@invalid.local`) return true;
  return false;
}

export function makeDenyPolicyBackend(cfg, apiImpl = api) {
  const policyId = cfg.denyPolicyId || 'agy-spend-cap-deny';
  const policyUrl =
    `https://iam.googleapis.com/v2/policies/cloudresourcemanager.googleapis.com%2Fprojects%2F${encodeURIComponent(cfg.projectId)}` +
    `/denypolicies/${encodeURIComponent(policyId)}`;
  const MAX_CONFLICT_RETRIES = 3;

  function locateTargetRule(policy) {
    const rules = Array.isArray(policy.rules)
      ? policy.rules.map((r) => ({ ...r, denyRule: r?.denyRule ? { ...r.denyRule } : undefined }))
      : [];
    let idx = rules.findIndex(
      (r) => Array.isArray(r?.denyRule?.deniedPermissions) && r.denyRule.deniedPermissions.includes(TARGET_DENIED_PERMISSION),
    );
    if (idx === -1) idx = rules.findIndex((r) => r && r.denyRule);
    if (idx === -1) {
      rules.push({
        denyRule: {
          deniedPrincipals: [defaultSentinelPrincipal(cfg)],
          deniedPermissions: [TARGET_DENIED_PERMISSION],
        },
      });
      idx = 0;
    }
    const existing = Array.isArray(rules[idx].denyRule.deniedPrincipals) ? [...rules[idx].denyRule.deniedPrincipals] : [];
    return { rules, idx, existing };
  }

  async function mutatePrincipals(transform) {
    for (let attempt = 1; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
      const getRes = await apiImpl('GET', policyUrl);
      if (!getRes.ok || !getRes.json) {
        throw new Error(`deny policy get HTTP ${getRes.status}`);
      }
      const policy = getRes.json;
      if (!policy.etag) {
        throw new Error('deny policy response missing etag');
      }
      const { rules, idx, existing } = locateTargetRule(policy);
      const { changed, nextPrincipals } = transform(existing);
      if (!changed) return;

      const deduped = Array.from(new Set(nextPrincipals.filter(Boolean)));
      if (deduped.length === 0) {
        deduped.push(defaultSentinelPrincipal(cfg));
      }
      if (deduped.length >= DENY_POLICY_PRINCIPAL_WARN_THRESHOLD) {
        log('WARNING', 'deny_policy_principal_limit_approaching', {
          denyPolicyId: policyId,
          principalCount: deduped.length,
          warnThreshold: DENY_POLICY_PRINCIPAL_WARN_THRESHOLD,
        });
      }
      rules[idx].denyRule.deniedPrincipals = deduped;
      const updatedPolicy = {
        ...policy,
        etag: policy.etag,
        rules,
      };
      const putRes = await apiImpl('PUT', policyUrl, updatedPolicy);
      if (putRes.ok) return;
      if ((putRes.status === 409 || putRes.status === 412) && attempt < MAX_CONFLICT_RETRIES) {
        continue;
      }
      throw new Error(`deny policy update HTTP ${putRes.status}`);
    }
  }

  return {
    policyUrl,
    async add(principal) {
      const p = String(principal || '').trim();
      if (!p.startsWith('principal://') || isSentinelPrincipal(p)) {
        throw new Error('deny policy add requires a non-sentinel canonical principal:// URI');
      }
      await mutatePrincipals((existing) => {
        if (existing.includes(p)) return { changed: false, nextPrincipals: existing };
        return { changed: true, nextPrincipals: [...existing, p] };
      });
    },
    async remove(principal) {
      const p = String(principal || '').trim();
      if (!p || isSentinelPrincipal(p)) return;
      await mutatePrincipals((existing) => {
        if (!existing.includes(p)) return { changed: false, nextPrincipals: existing };
        const remaining = existing.filter((x) => x !== p);
        if (remaining.length === 0) remaining.push(defaultSentinelPrincipal(cfg));
        return { changed: true, nextPrincipals: remaining };
      });
    },
    async members() {
      const getRes = await apiImpl('GET', policyUrl);
      if (!getRes.ok || !getRes.json) {
        throw new Error(`deny policy get HTTP ${getRes.status}`);
      }
      const { existing } = locateTargetRule(getRes.json);
      return existing.filter((p) => p.startsWith('principal://') && !isSentinelPrincipal(p));
    },
  };
}

// Computes cycle-scoped effective spend meters from a Firestore usage document while preserving
// historical usd / inQuotaUsd / overageUsd / thirdPartyUsd intact for finance reconciliation.
export function computeEffectiveMeters(doc, month, weekKey) {
  const historicalUsd = Number(doc?.usd || 0);
  const activeMonthlyOffset =
    doc && String(doc.resetOffsetMonth || '') === String(month || '')
      ? Math.max(0, Number(doc.resetOffsetMonthlyUsd || 0))
      : 0;
  const effectiveMonthlyUsd = Math.max(0, Number((historicalUsd - activeMonthlyOffset).toFixed(6)));

  const wkMap = doc && doc.wk && typeof doc.wk === 'object' ? doc.wk : null;
  const rawWeeklyInQuotaUsd =
    wkMap && weekKey && Object.prototype.hasOwnProperty.call(wkMap, weekKey)
      ? Number(wkMap[weekKey] || 0)
      : doc && String(doc.weekKey || '') === String(weekKey || '')
        ? Number(doc.weeklyInQuotaUsd || 0)
        : 0;
  const activeWeeklyOffset =
    doc && String(doc.resetOffsetWeekKey || '') === String(weekKey || '')
      ? Math.max(0, Number(doc.resetOffsetWeeklyUsd || 0))
      : 0;
  const effectiveWeeklyUsd = Math.max(0, Number((rawWeeklyInQuotaUsd - activeWeeklyOffset).toFixed(6)));

  return {
    historicalUsd,
    activeMonthlyOffset,
    effectiveMonthlyUsd,
    rawWeeklyInQuotaUsd,
    activeWeeklyOffset,
    effectiveWeeklyUsd,
  };
}

// ---- Core operations ----

export function makeApp(
  cfg,
  store = makeStore(cfg),
  group = makeGroup(cfg),
  now = () => Date.now(),
  notifyAlert = (alert) => sendAlertWebhook(cfg, alert),
  denyPolicy = makeDenyPolicyBackend(cfg),
  fetchWindowAnchor = null,
) {
  const tz = cfg.billingTimezone || DEFAULT_BILLING_TIMEZONE;
  let liveWindowAnchor = cfg.weeklyWindowAnchorSec > 0 ? { windowStartSec: cfg.weeklyWindowAnchorSec } : null;

  const currentMonth = () => formatBillingMonth(now(), tz);
  const activeAnchorSec = () => (liveWindowAnchor?.windowStartSec || cfg.weeklyWindowAnchorSec || 0);
  const currentWeekKey = () => formatBillingWeekKey(now(), tz, activeAnchorSec());

  function resolveDocPrincipal(d) {
    if (!d || typeof d !== 'object') return null;
    if (d.principal) {
      const parsed = parseUserPrincipal(String(d.principal));
      if (parsed) return parsed;
    }
    return parseUserPrincipal(String(d.user || ''));
  }

  function resolveBackendAction(principalInfo) {
    const backend = cfg.enforcementBackend || 'cloud_identity_group';
    if (backend === 'iam_deny_policy') {
      return { kind: 'deny_policy', target: principalInfo.principal };
    }
    if (backend === 'auto') {
      if (principalInfo.kind === 'wif') {
        return { kind: 'deny_policy', target: principalInfo.principal };
      }
      return { kind: 'group', target: principalInfo.email };
    }
    if (principalInfo.kind === 'google') {
      return { kind: 'group', target: principalInfo.email };
    }
    return null;
  }

  async function enforceAdd(principalInfo) {
    const route = resolveBackendAction(principalInfo);
    if (!route) {
      log('WARNING', 'wif_principal_requires_deny_policy_backend', {
        user: principalInfo.display,
        enforcementBackend: cfg.enforcementBackend || 'cloud_identity_group',
      });
      return false;
    }
    if (route.kind === 'deny_policy') {
      await denyPolicy.add(route.target);
    } else {
      await group.add(route.target);
    }
    return true;
  }

  async function enforceRemove(principalInfo) {
    const route = resolveBackendAction(principalInfo);
    if (!route) return;
    if (route.kind === 'deny_policy') {
      await denyPolicy.remove(route.target);
    } else {
      await group.remove(route.target);
    }
  }

  async function safeNotify(alert) {
    if (!cfg.alertWebhookUrl) return;
    try {
      await notifyAlert(alert);
    } catch (err) {
      log('WARNING', 'alert_webhook_failed', {
        alertEvent: alert.event,
        user: alert.user,
        error: String((err && err.message) || err),
      });
    }
  }

  async function limits(principalInfo) {
    const p = typeof principalInfo === 'string' ? parseUserPrincipal(principalInfo) : principalInfo;
    if (!p) return { capUsd: cfg.monthlyCapUsd, weeklyCapUsd: cfg.weeklyQuotaCapUsd || 0, exempt: false };
    let o = await store.get('overrides', p.docKey);
    if (!o && p.docKey !== p.display) {
      o = await store.get('overrides', p.display);
    }
    o = o || {};
    const isExempt =
      cfg.exempt.has(p.display.toLowerCase()) ||
      cfg.exempt.has(p.principal.toLowerCase()) ||
      cfg.exempt.has(p.docKey.toLowerCase()) ||
      o.exempt === true;
    return {
      capUsd: o.monthlyCapUsd > 0 ? o.monthlyCapUsd : cfg.monthlyCapUsd,
      weeklyCapUsd: o.weeklyQuotaCapUsd >= 0 ? o.weeklyQuotaCapUsd : (cfg.weeklyQuotaCapUsd || 0),
      exempt: isExempt,
    };
  }

  async function block(docId, principalInfo, state, extra, capUsd, capReason) {
    await store.patch('usage', docId, {
      state,
      capReason: capReason || (state === STATES.COOLDOWN ? 'cooldown' : 'monthly'),
      blockedAt: new Date(now()),
      groupSynced: false,
      enforced: cfg.enforce,
      ...extra,
    });
    const eventName = state === STATES.CAPPED ? 'user_capped' : 'user_cooldown';
    log('NOTICE', eventName, {
      user: principalInfo.display,
      principalKind: principalInfo.kind,
      capReason: capReason || (state === STATES.COOLDOWN ? 'cooldown' : 'monthly'),
      enforced: cfg.enforce,
    });
    await safeNotify({
      event: eventName,
      user: principalInfo.display,
      percent: 100,
      monthlyCapUsd: capUsd,
      capReason: capReason || (state === STATES.COOLDOWN ? 'cooldown' : 'monthly'),
      mode: cfg.enforce ? 'enforce' : 'monitor',
      ...(cfg.itContactEmail ? { itContactEmail: cfg.itContactEmail } : {}),
    });
    if (!cfg.enforce) return;
    try {
      const synced = await enforceAdd(principalInfo);
      if (synced) {
        await store.patch('usage', docId, { groupSynced: true });
      }
    } catch (err) {
      log('ERROR', 'enforcement_add_failed', {
        user: principalInfo.display,
        principalKind: principalInfo.kind,
        error: String(err.message),
      });
    }
  }

  async function release(docId, principalInfo, reason) {
    if (cfg.enforce) await enforceRemove(principalInfo);
    await store.patch('usage', docId, {
      state: STATES.OK,
      capReason: undefined,
      groupSynced: true,
      cooldownUntil: undefined,
      releasedAt: new Date(now()),
    });
    log('NOTICE', 'user_released', { user: principalInfo.display, principalKind: principalInfo.kind, reason });
  }

  async function handleEntry(entry) {
    const u = parseLogEntry(entry, cfg, { weeklyAnchorSec: activeAnchorSec() });
    if (u.skip) return { counted: false, reason: u.skip };
    const nowMinute = Math.floor(now() / 60_000);
    const total = await store.addUsage(u, nowMinute);
    if (total === null) return { counted: false, reason: 'duplicate' };
    if (u.month !== currentMonth()) return { counted: true };

    const principalInfo = parseUserPrincipal(u.principal) || parseUserPrincipal(u.email);
    const docId = `${u.month}_${u.docKey}`;
    const [doc, lim] = await Promise.all([store.get('usage', docId), limits(principalInfo)]);
    const buckets = doc?.vb || {};
    const cutoff = nowMinute - cfg.velocityWindowMin;
    let windowUsd = 0;
    const stale = {};
    for (const [k, v] of Object.entries(buckets)) {
      const minute = Number(k.slice(1));
      if (minute > cutoff) windowUsd += Number(v) || 0;
      else stale[`vb.${k}`] = undefined;
    }

    const weekKey = currentWeekKey();
    const meters = computeEffectiveMeters({ ...(doc || {}), usd: total }, u.month, weekKey);
    const prevEffectiveUsd = Math.max(0, Number((meters.effectiveMonthlyUsd - u.usd).toFixed(6)));

    // Keep top-level dashboard snapshot fields fresh alongside atomic map increments.
    const metaPatch = {
      ...((Object.keys(stale).length > 30) ? stale : {}),
      effectiveMonthlyUsd: meters.effectiveMonthlyUsd,
      weeklyInQuotaUsd: Number(meters.rawWeeklyInQuotaUsd.toFixed(6)),
      effectiveWeeklyUsd: meters.effectiveWeeklyUsd,
      weekKey,
    };
    await store.patch('usage', docId, metaPatch);

    const decision = evaluate(
      {
        usd: total,
        prevUsd: total - u.usd,
        effectiveUsd: meters.effectiveMonthlyUsd,
        prevEffectiveUsd,
        weeklyUsd: meters.effectiveWeeklyUsd,
        windowUsd,
        state: doc?.state,
        capUsd: lim.capUsd,
        weeklyCapUsd: lim.weeklyCapUsd,
        exempt: lim.exempt,
      },
      cfg,
    );
    for (const pct of decision.newAlerts) {
      log('NOTICE', 'spend_alert', { user: u.email, percent: pct, capUsd: lim.capUsd });
      await safeNotify({
        event: 'spend_alert',
        user: u.email,
        percent: pct,
        monthlyCapUsd: lim.capUsd,
        mode: cfg.enforce ? 'enforce' : 'monitor',
        ...(cfg.itContactEmail ? { itContactEmail: cfg.itContactEmail } : {}),
      });
    }
    if (decision.action === 'cap') {
      await block(docId, principalInfo, STATES.CAPPED, { cooldownUntil: undefined }, lim.capUsd, decision.capReason);
    }
    if (decision.action === 'cooldown') {
      await block(
        docId,
        principalInfo,
        STATES.COOLDOWN,
        { cooldownUntil: new Date(now() + cfg.cooldownMin * 60_000) },
        lim.capUsd,
        'cooldown',
      );
    }
    return { counted: true, action: decision.action, ...(decision.capReason ? { capReason: decision.capReason } : {}) };
  }

  async function resolveUserDocForIdentity(identity, headers = {}, month = currentMonth()) {
    const basePrincipal = parseUserPrincipal(identity);
    if (!basePrincipal) return null;

    let resolvedPrincipal = basePrincipal;
    let doc = null;

    if (basePrincipal.kind === 'google') {
      const headerWif = extractOptionalIapWifId(headers);
      const wifCandidate =
        headerWif && (!headerWif.email || headerWif.email === basePrincipal.email)
          ? headerWif
          : cfg.wifPoolId
            ? parseUserPrincipal(
                `principal://iam.googleapis.com/locations/global/workforcePools/${cfg.wifPoolId}/subject/${basePrincipal.email}`,
              )
            : null;
      if (wifCandidate) {
        const [wifDoc, googDoc] = await Promise.all([
          store.get('usage', `${month}_${wifCandidate.docKey}`),
          store.get('usage', `${month}_${basePrincipal.docKey}`),
        ]);
        if (wifDoc || (!googDoc && (headerWif || cfg.enforcementBackend === 'iam_deny_policy'))) {
          resolvedPrincipal = wifCandidate;
          doc = wifDoc;
        } else {
          doc = googDoc;
        }
      } else {
        doc = await store.get('usage', `${month}_${basePrincipal.docKey}`);
      }
    } else {
      doc = await store.get('usage', `${month}_${basePrincipal.docKey}`);
    }

    return { principal: resolvedPrincipal, doc };
  }

  // Read-only single-user current billing-month status for optional GET /me endpoint.
  async function getMe(identity, headers = {}) {
    const month = currentMonth();
    const weekKey = currentWeekKey();
    const found = await resolveUserDocForIdentity(identity, headers, month);
    if (!found) return null;

    const { principal: resolvedPrincipal, doc } = found;
    const lim = await limits(resolvedPrincipal);
    const meters = computeEffectiveMeters(doc, month, weekKey);
    const usd = Number(meters.historicalUsd.toFixed(4));
    const effectiveMonthlyUsd = Number(meters.effectiveMonthlyUsd.toFixed(4));
    const resetOffsetMonthlyUsd = Number(meters.activeMonthlyOffset.toFixed(4));
    const weeklyInQuotaUsd = Number(meters.rawWeeklyInQuotaUsd.toFixed(4));
    const effectiveWeeklyUsd = Number(meters.effectiveWeeklyUsd.toFixed(4));
    const resetOffsetWeeklyUsd = Number(meters.activeWeeklyOffset.toFixed(4));
    const capUsd = lim.capUsd;
    const percent = capUsd > 0 ? Number(((effectiveMonthlyUsd / capUsd) * 100).toFixed(1)) : 0;

    return {
      user: resolvedPrincipal.display,
      principal: resolvedPrincipal.principal,
      principalKind: resolvedPrincipal.kind,
      month,
      weekKey,
      billingTimezone: tz,
      usd,
      effectiveMonthlyUsd,
      resetOffsetMonthlyUsd,
      inQuotaUsd: Number((Number(doc?.inQuotaUsd) || 0).toFixed(4)),
      overageUsd: Number((Number(doc?.overageUsd) || 0).toFixed(4)),
      thirdPartyUsd: Number((Number(doc?.thirdPartyUsd) || 0).toFixed(4)),
      weeklyInQuotaUsd,
      effectiveWeeklyUsd,
      resetOffsetWeeklyUsd,
      weeklyCapUsd: lim.weeklyCapUsd,
      wtu: Math.round(Number(doc?.wtu) || 0),
      tokens: Math.round(Number(doc?.tokens) || 0),
      calls: Math.round(Number(doc?.calls) || 0),
      capUsd,
      percent,
      state: doc?.state || STATES.OK,
      capReason: doc?.capReason || null,
      mode: cfg.enforce ? 'enforce' : 'monitor',
      exempt: lim.exempt,
      cooldownUntil: doc?.cooldownUntil || null,
      updatedAt: doc?.updatedAt || null,
      ...(cfg.itContactEmail ? { itContactEmail: cfg.itContactEmail } : {}),
    };
  }

  // Opt-in IAP-authenticated admin unblock. Removes user from Cloud Identity deny group or
  // WIF IAM v2 deny policy, writes cycle-scoped reset offsets (preserving exact historical spend
  // intact for finance/reconciliation), clears capped/cooldown state, and appends an immutable
  // Firestore audit_log record + structured Cloud Logging entry.
  async function adminUnblock({ caller, targetUser, reason = '', resetScope = 'both' }) {
    const scope = VALID_RESET_SCOPES.has(resetScope) ? resetScope : 'both';
    const month = currentMonth();
    const weekKey = currentWeekKey();
    const found = await resolveUserDocForIdentity(targetUser, {}, month);
    if (!found) {
      const err = new Error('invalid target user');
      err.statusCode = 400;
      throw err;
    }
    const { principal: targetPrincipal, doc } = found;
    const docId = `${month}_${targetPrincipal.docKey}`;
    const meters = computeEffectiveMeters(doc, month, weekKey);
    const nextMonthlyOffset = scope === 'weekly' ? meters.activeMonthlyOffset : Number(meters.historicalUsd.toFixed(6));
    const nextWeeklyOffset = scope === 'monthly' ? meters.activeWeeklyOffset : Number(meters.rawWeeklyInQuotaUsd.toFixed(6));
    const nextEffectiveMonthly = Math.max(0, Number((meters.historicalUsd - nextMonthlyOffset).toFixed(6)));
    const nextEffectiveWeekly = Math.max(0, Number((meters.rawWeeklyInQuotaUsd - nextWeeklyOffset).toFixed(6)));

    if (cfg.enforce) {
      await enforceRemove(targetPrincipal);
    }

    const nowDate = new Date(now());
    const cleanReason = String(reason || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 240);
    await store.patch('usage', docId, {
      user: targetPrincipal.display,
      month,
      weekKey,
      docKey: targetPrincipal.docKey,
      principal: targetPrincipal.principal,
      principalKind: targetPrincipal.kind,
      state: STATES.OK,
      capReason: undefined,
      cooldownUntil: undefined,
      groupSynced: true,
      releasedAt: nowDate,
      unblockedBy: caller,
      resetOffsetMonthlyUsd: nextMonthlyOffset,
      resetOffsetMonth: month,
      resetOffsetWeeklyUsd: nextWeeklyOffset,
      resetOffsetWeekKey: weekKey,
      effectiveMonthlyUsd: nextEffectiveMonthly,
      effectiveWeeklyUsd: nextEffectiveWeekly,
      updatedAt: nowDate,
    });

    const auditId = `${now()}_${crypto.randomBytes(6).toString('hex')}`;
    const auditRecord = {
      action: 'admin_unblock',
      actor: caller,
      targetUser: targetPrincipal.display,
      targetPrincipal: targetPrincipal.principal,
      principalKind: targetPrincipal.kind,
      month,
      weekKey,
      billingTimezone: tz,
      resetScope: scope,
      reason: cleanReason || 'admin unblock',
      previousState: doc?.state || STATES.OK,
      previousCapReason: doc?.capReason || '',
      historicalUsd: Number(meters.historicalUsd.toFixed(4)),
      resetOffsetMonthlyUsd: Number(nextMonthlyOffset.toFixed(4)),
      effectiveMonthlyUsd: Number(nextEffectiveMonthly.toFixed(4)),
      weeklyInQuotaUsd: Number(meters.rawWeeklyInQuotaUsd.toFixed(4)),
      resetOffsetWeeklyUsd: Number(nextWeeklyOffset.toFixed(4)),
      effectiveWeeklyUsd: Number(nextEffectiveWeekly.toFixed(4)),
      mode: cfg.enforce ? 'enforce' : 'monitor',
      enforcementBackend: cfg.enforcementBackend || 'cloud_identity_group',
      enforcedRemoval: cfg.enforce,
      createdAt: nowDate,
    };
    if (typeof store.createAuditLog === 'function') {
      await store.createAuditLog(auditId, auditRecord);
    } else {
      await store.patch('audit_log', auditId, auditRecord);
    }

    log('NOTICE', 'admin_unblock', {
      auditId,
      actor: caller,
      user: targetPrincipal.display,
      principalKind: targetPrincipal.kind,
      resetScope: scope,
      historicalUsd: auditRecord.historicalUsd,
      resetOffsetMonthlyUsd: auditRecord.resetOffsetMonthlyUsd,
      resetOffsetWeeklyUsd: auditRecord.resetOffsetWeeklyUsd,
      enforcedRemoval: cfg.enforce,
    });

    return {
      ok: true,
      auditId,
      actor: caller,
      user: targetPrincipal.display,
      principal: targetPrincipal.principal,
      principalKind: targetPrincipal.kind,
      month,
      weekKey,
      billingTimezone: tz,
      state: STATES.OK,
      historicalUsd: auditRecord.historicalUsd,
      effectiveMonthlyUsd: auditRecord.effectiveMonthlyUsd,
      resetOffsetMonthlyUsd: auditRecord.resetOffsetMonthlyUsd,
      weeklyInQuotaUsd: auditRecord.weeklyInQuotaUsd,
      effectiveWeeklyUsd: auditRecord.effectiveWeeklyUsd,
      resetOffsetWeeklyUsd: auditRecord.resetOffsetWeeklyUsd,
      mode: cfg.enforce ? 'enforce' : 'monitor',
    };
  }

  // Writes status/service so dashboards can show the mode, default caps, timezone, and heartbeat.
  async function heartbeat() {
    if (cfg.weeklyQuotaCapUsd > 0 && !cfg.weeklyWindowAnchorSec) {
      const loader = fetchWindowAnchor || ((proj, ts) => fetchRatev2WindowAnchor(proj, ts));
      try {
        const fetched = await loader(cfg.projectId, now());
        if (fetched && fetched.windowStartSec > 0) liveWindowAnchor = fetched;
      } catch {
        // Best effort: fall back to Monday-anchored billing week.
      }
    }
    try {
      await store.patch('status', 'service', {
        mode: cfg.enforce ? 'enforce' : 'monitor',
        enforcementBackend: cfg.enforcementBackend || 'cloud_identity_group',
        monthlyCapUsd: cfg.monthlyCapUsd,
        weeklyQuotaCapUsd: cfg.weeklyQuotaCapUsd || 0,
        velocityCapUsd: cfg.velocityCapUsd,
        costBasis: cfg.costBasis,
        billingTimezone: tz,
        currentMonth: currentMonth(),
        currentWeekKey: currentWeekKey(),
        weeklyWindowStart: liveWindowAnchor?.windowStartAt || '',
        weeklyWindowResetAt: liveWindowAnchor?.windowResetAt || '',
        adminUnblockEnabled: Boolean(cfg.adminEmails && cfg.adminEmails.size > 0),
        updatedAt: new Date(now()),
      });
    } catch (err) {
      log('WARNING', 'status_write_failed', { error: String(err.message) });
    }
  }

  // Lifts expired cooldowns, weekly resets, and top-ups; retries failed enforcement adds; closes old months.
  async function sweep() {
    await heartbeat();
    const month = currentMonth();
    const weekKey = currentWeekKey();
    const result = { released: 0, retried: 0, closed: 0, errors: 0 };
    for (const d of await store.blockedDocs()) {
      const principalInfo = resolveDocPrincipal(d);
      if (!principalInfo || !/^\d{4}-\d{2}$/.test(d.month || '')) continue;
      const docKey = d.docKey || principalInfo.docKey;
      const docId = `${d.month}_${docKey}`;
      try {
        if (d.month !== month) {
          await store.patch('usage', docId, { state: STATES.CLOSED });
          result.closed += 1;
          continue;
        }
        const lim = await limits(principalInfo);
        const meters = computeEffectiveMeters(d, month, weekKey);
        const underMonthly = lim.exempt || meters.effectiveMonthlyUsd < lim.capUsd;
        const underWeekly = lim.exempt || !(lim.weeklyCapUsd > 0) || meters.effectiveWeeklyUsd < lim.weeklyCapUsd;
        const underCap = underMonthly && underWeekly;
        const cooldownOver = d.state === STATES.COOLDOWN && Date.parse(d.cooldownUntil || '') <= now();
        if (underCap && (d.state === STATES.CAPPED || cooldownOver)) {
          const releaseReason =
            d.state === STATES.COOLDOWN
              ? 'cooldown_over'
              : d.capReason === 'weekly'
                ? 'weekly_reset'
                : 'cap_raised';
          await release(docId, principalInfo, releaseReason);
          result.released += 1;
        } else if (!underCap && cooldownOver) {
          const nextReason = !underMonthly ? 'monthly' : 'weekly';
          await store.patch('usage', docId, { state: STATES.CAPPED, capReason: nextReason, cooldownUntil: undefined });
        } else if (cfg.enforce && d.groupSynced === false) {
          const synced = await enforceAdd(principalInfo);
          if (synced) {
            await store.patch('usage', docId, { groupSynced: true });
            result.retried += 1;
          }
        }
      } catch (err) {
        result.errors += 1;
        log('ERROR', 'sweep_user_failed', { user: principalInfo.display, error: String(err.message) });
      }
    }
    return result;
  }

  // Monthly reset: anyone enforced without a block in the current billing month is let back in.
  async function reset() {
    const swept = await sweep();
    const month = currentMonth();
    let removed = 0;
    const backend = cfg.enforcementBackend || 'cloud_identity_group';
    if (cfg.enforce) {
      if (backend === 'cloud_identity_group' || backend === 'auto') {
        for (const email of await group.members()) {
          if (!EMAIL_RE.test(email)) continue;
          try {
            const d = await store.get('usage', `${month}_${email}`);
            if (d?.state === STATES.CAPPED || d?.state === STATES.COOLDOWN) continue;
            await group.remove(email);
            log('NOTICE', 'user_released', { user: email, reason: 'monthly_reset' });
            removed += 1;
          } catch (err) {
            swept.errors += 1;
            log('ERROR', 'reset_user_failed', { user: email, error: String(err.message) });
          }
        }
      }
      if (backend === 'iam_deny_policy' || backend === 'auto') {
        for (const principal of await denyPolicy.members()) {
          const p = parseUserPrincipal(principal);
          if (!p) continue;
          try {
            const d = await store.get('usage', `${month}_${p.docKey}`);
            if (d?.state === STATES.CAPPED || d?.state === STATES.COOLDOWN) continue;
            await denyPolicy.remove(p.principal);
            log('NOTICE', 'user_released', { user: p.display, principalKind: p.kind, reason: 'monthly_reset' });
            removed += 1;
          } catch (err) {
            swept.errors += 1;
            log('ERROR', 'reset_user_failed', { user: p.display, error: String(err.message) });
          }
        }
      }
    }
    return { ...swept, removed };
  }

  function isAuthorizedAdmin(identity) {
    if (!cfg.adminEmails || cfg.adminEmails.size === 0) return { enabled: false, allowed: false };
    const parsed = parseUserPrincipal(identity);
    if (!parsed) return { enabled: true, allowed: false };
    const allowed =
      cfg.adminEmails.has(parsed.principal.toLowerCase()) ||
      (parsed.email && cfg.adminEmails.has(parsed.email.toLowerCase())) ||
      cfg.adminEmails.has(parsed.display.toLowerCase());
    return { enabled: true, allowed: Boolean(allowed) };
  }

  return { handleEntry, sweep, reset, heartbeat, getMe, adminUnblock, isAuthorizedAdmin, cfg };
}

// ---- HTTP server ----

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('too large'), { tooLarge: true }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function makeServer(app) {
  // Authentication is done by Cloud Run IAM (deploy with --no-allow-unauthenticated
  // and --ingress=internal for Pub/Sub + Scheduler; enable --iap on a separate
  // Load Balancer / Cloud Run IAP route if exposing optional GET /me or POST /admin/unblock).
  // TODO(security): if exposed outside Cloud Run IAM/IAP, verify Pub/Sub OIDC tokens
  // and cryptographic x-goog-iap-jwt-assertion signatures before trusting headers,
  // and add per-IP/per-user rate limiting at Cloud Armor or the HTTP handler.
  return http.createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      });
      res.end(body ? JSON.stringify(body) : '');
    };
    try {
      const path = (req.url || '').split('?')[0];
      if (req.method === 'GET' && path === '/healthz') return send(200, { ok: true });
      if (req.method === 'GET' && path === '/me') {
        const identity = extractIapUserEmail(req.headers);
        if (!identity) return send(401, { error: 'unauthorized' });
        const status = await app.getMe(identity, req.headers);
        if (!status) return send(401, { error: 'unauthorized' });
        return send(200, status);
      }
      if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
      if (path === '/admin/unblock') {
        // Fail-closed 403 unless ADMIN_EMAILS is configured.
        const hasAdmins = Boolean(app.cfg?.adminEmails && app.cfg.adminEmails.size > 0);
        if (!hasAdmins) return send(403, { error: 'admin unblock is disabled (ADMIN_EMAILS not configured)' });
        const caller = extractIapUserEmail(req.headers);
        if (!caller) return send(401, { error: 'unauthorized' });
        const authCheck = app.isAuthorizedAdmin(caller);
        if (!authCheck.allowed) return send(403, { error: 'forbidden' });
        const csrfHeader = String(req.headers['x-requested-with'] || '').trim();
        if (csrfHeader !== ADMIN_CSRF_HEADER_VALUE) {
          return send(403, { error: `missing or invalid X-Requested-With header (expected ${ADMIN_CSRF_HEADER_VALUE})` });
        }
        const contentType = String(req.headers['content-type'] || '').toLowerCase().split(';')[0].trim();
        if (contentType !== 'application/json') {
          return send(415, { error: 'Content-Type must be application/json' });
        }
        let body;
        try {
          const raw = await readBody(req, MAX_ADMIN_BODY_BYTES);
          body = JSON.parse(raw || '{}');
        } catch (err) {
          return send(err.tooLarge ? 413 : 400, { error: err.tooLarge ? 'payload too large' : 'invalid JSON body' });
        }
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.user !== 'string' || !body.user.trim()) {
          return send(400, { error: 'user is required' });
        }
        if (body.resetScope !== undefined && !VALID_RESET_SCOPES.has(String(body.resetScope))) {
          return send(400, { error: 'resetScope must be both, monthly, or weekly' });
        }
        try {
          const out = await app.adminUnblock({
            caller,
            targetUser: body.user.trim(),
            reason: typeof body.reason === 'string' ? body.reason : '',
            resetScope: body.resetScope ? String(body.resetScope) : 'both',
          });
          return send(200, out);
        } catch (err) {
          if (err && err.statusCode === 400) return send(400, { error: err.message });
          throw err;
        }
      }
      if (path === '/pubsub') {
        let entry;
        try {
          const envelope = JSON.parse(await readBody(req));
          entry = JSON.parse(Buffer.from(envelope.message.data, 'base64').toString('utf8'));
        } catch (err) {
          log('WARNING', err.tooLarge ? 'message_too_large_dropped' : 'message_unreadable_dropped');
          return send(204);
        }
        await app.handleEntry(entry);
        return send(204);
      }
      if (path === '/sweep') return send(200, await app.sweep());
      if (path === '/reset') return send(200, await app.reset());
      return send(404, { error: 'not found' });
    } catch (err) {
      log('ERROR', 'request_failed', { error: String(err.message) });
      return send(500, { error: 'internal error' });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { cfg, errors } = loadConfig();
  if (errors.length) {
    log('CRITICAL', 'bad_config', { errors });
    process.exit(1);
  }
  const port = Number(process.env.PORT || 8080);
  // Cloud Run needs 0.0.0.0; anywhere else stay on loopback.
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  const app = makeApp(cfg);
  makeServer(app).listen(port, host, () => {
    log('INFO', 'started', {
      enforce: cfg.enforce,
      enforcementBackend: cfg.enforcementBackend,
      costBasis: cfg.costBasis,
      billingTimezone: cfg.billingTimezone,
      monthlyCapUsd: cfg.monthlyCapUsd,
      weeklyQuotaCapUsd: cfg.weeklyQuotaCapUsd,
      adminUnblockEnabled: cfg.adminEmails.size > 0,
    });
    if (process.env.K_SERVICE) app.heartbeat();
  });
}
