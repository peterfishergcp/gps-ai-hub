import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BQ_MAX_BYTES_BILLED,
  RATEV2_WTU_WINDOW_SECONDS,
  aggregateBaicLoggingEntries,
  buildAllSpansSummarySql,
  fetchLiveProjectDashboards,
  formatBillingMonth,
  httpsJsonRequest,
  parseRatev2WtuPool,
  parseUserCapsDocuments,
  parseUserCapsStatusDoc,
} from '../src/collector.mjs';

describe('GCP Read-Only Collector (src/collector.mjs)', () => {
  it('rejects invalid project IDs and SQL injection attempts', async () => {
    const badIds = ['', 'INVALID_UPPER', 'proj; DROP TABLE x', '../etc/passwd', 'ab', '1starts-with-num'];
    for (const id of badIds) {
      const res = await fetchLiveProjectDashboards(id, 30, {
        tokenResolver: async () => ({ token: 'mock-unused-test-token-123456789', source: 'test' }),
      });
      assert.equal(res.ok, false);
      assert.equal(res.status, 400);
    }
  });

  it('rejects non-HTTPS or non-allowlisted target hosts in httpsJsonRequest', async () => {
    await assert.rejects(() => httpsJsonRequest('http://bigquery.googleapis.com/test'), /HTTPS is strictly required/);
    await assert.rejects(() => httpsJsonRequest('https://evil.example.com/steal'), /not in the allowlisted GCP API set/);
  });

  it('validates BigQuery identifiers and enforces named @windowDays parameter', () => {
    const sql = buildAllSpansSummarySql('sample-project-01', 'trace_link');
    assert.match(sql, /INTERVAL @windowDays DAY/);
    assert.match(sql, /`sample-project-01\.trace_link\._AllSpans`/);
    assert.throws(() => buildAllSpansSummarySql('sample-project-01', 'bad;dataset'));
  });

  it('collects multi-region Discovery Engine, Cloud Run, IAM, Billing, BQ, Logging, and Firestore cleanly', async () => {
    const todayIso = new Date().toISOString();
    const curMonth = formatBillingMonth(Date.now(), 'America/Los_Angeles');
    const activeWindowStartSec = Math.floor(Date.now() / 1000) - 2 * 86400;
    const expiredWindowStartSec = Math.floor(Date.now() / 1000) - 8 * 86400;
    let bqPayloadSeen = null;

    const fakeHttp = async (urlStr, opts) => {
      const u = new URL(urlStr);
      const p = u.pathname;

      if (u.hostname === 'discoveryengine.googleapis.com' && p.endsWith('/licenseConfigs')) {
        return {
          status: 200,
          json: {
            licenseConfigs: [
              { name: 'projects/sample-project-01/locations/global/licenseConfigs/lc-paid', licenseCount: 50, state: 'ACTIVE', freeTrial: false, subscriptionTier: 'STANDARD' },
            ],
          },
        };
      }
      if (u.hostname === 'us-discoveryengine.googleapis.com' && p.endsWith('/licenseConfigs')) {
        return {
          status: 200,
          json: {
            licenseConfigs: [
              { name: 'projects/sample-project-01/locations/us/licenseConfigs/lc-paid', licenseCount: 50, state: 'ACTIVE', freeTrial: false, subscriptionTier: 'STANDARD' },
              { name: 'projects/sample-project-01/locations/us/licenseConfigs/lc-trial', licenseCount: 10, state: 'ACTIVE', freeTrial: true, subscriptionTier: 'ENTERPRISE' },
            ],
          },
        };
      }
      if (p.endsWith('/userLicenses')) {
        const isGlobal = u.hostname === 'discoveryengine.googleapis.com';
        return {
          status: 200,
          json: {
            userLicenses: isGlobal
              ? [{ userPrincipal: 'Alice@Agency.Gov', licenseAssignmentState: 'ASSIGNED', licenseConfig: '.../lc-paid', lastLoginTime: todayIso }]
              : [
                  { userPrincipal: 'alice@agency.gov', licenseAssignmentState: 'UNASSIGNED', licenseConfig: '.../lc-paid' },
                  { userPrincipal: 'bob@agency.gov', licenseAssignmentState: 'ASSIGNED', licenseConfig: '.../lc-trial' },
                ],
          },
        };
      }
      if (p.endsWith('/engines')) {
        return {
          status: 200,
          json: {
            engines: u.hostname === 'discoveryengine.googleapis.com'
              ? [{ name: '.../engines/eng-1', displayName: 'Portal App', solutionType: 'SOLUTION_TYPE_SEARCH', dataStoreIds: ['ds-1'] }]
              : [],
          },
        };
      }
      if (p.endsWith('/dataStores')) {
        return {
          status: 200,
          json: {
            dataStores: u.hostname === 'discoveryengine.googleapis.com'
              ? [{ name: '.../dataStores/ds-1', displayName: 'SharePoint Policies', dataProtectionPolicy: { enabled: true } }]
              : [],
          },
        };
      }
      if (u.hostname === 'cloudbilling.googleapis.com') {
        return { status: 200, json: { billingEnabled: true, billingAccountName: 'billingAccounts/01ABCD-EFGH23' } };
      }
      if (u.hostname === 'billingbudgets.googleapis.com') {
        return {
          status: 200,
          json: {
            budgets: [
              { displayName: 'Vertex AI Cap', amount: { specifiedAmount: { units: '1500' } }, budgetFilter: { services: ['services/C7E2-9256-1C43'] }, spendCap: { outputState: 'ENFORCED' } },
            ],
          },
        };
      }
      if (u.hostname === 'run.googleapis.com') {
        return {
          status: 200,
          json: {
            services: [
              { name: 'projects/sample-project-01/locations/us-central1/services/admin-dashboards', iapEnabled: true, ingress: 'INGRESS_TRAFFIC_ALL', template: { serviceAccount: 'admin-dashboards-ro@sample-project-01.iam.gserviceaccount.com' } },
              { name: 'projects/sample-project-01/locations/us-central1/services/legacy-demo', iapEnabled: false, ingress: 'INGRESS_TRAFFIC_ALL', template: { serviceAccount: '123456-compute@developer.gserviceaccount.com' } },
            ],
          },
        };
      }
      if (u.hostname === 'cloudresourcemanager.googleapis.com' && p.includes(':getIamPolicy')) {
        return {
          status: 200,
          json: {
            bindings: [
              { role: 'roles/owner', members: ['user:owner@agency.gov'] },
              { role: 'roles/editor', members: ['serviceAccount:123456-compute@developer.gserviceaccount.com'] },
              { role: 'roles/viewer', members: ['serviceAccount:admin-dashboards-ro@sample-project-01.iam.gserviceaccount.com'] },
            ],
          },
        };
      }
      if (u.hostname === 'cloudresourcemanager.googleapis.com') {
        return { status: 200, json: { name: 'projects/1234567890' } };
      }
      if (u.hostname === 'bigquery.googleapis.com' && p.endsWith('/datasets')) {
        return { status: 200, json: { datasets: [{ datasetReference: { datasetId: 'trace_link' } }] } };
      }
      if (u.hostname === 'bigquery.googleapis.com' && p.endsWith('/queries')) {
        const body = JSON.parse(opts.bodyStr);
        bqPayloadSeen = body;
        if (body.query.includes('COUNT(*) AS total_spans')) {
          return {
            status: 200,
            json: { totalBytesProcessed: '4096', rows: [{ f: [{ v: '120' }, { v: '40' }, { v: '10' }, { v: '5' }, { v: '20' }, { v: '8' }] }] },
          };
        }
        return { status: 200, json: { rows: [] } };
      }
      if (u.hostname === 'logging.googleapis.com') {
        return {
          status: 200,
          json: {
            entries: [
              {
                labels: { user_id: 'user:alice@agency.gov', model: 'gemini-3.8-flash', model_provider: 'Google', trajectory_id: 't1' },
                jsonPayload: { metadata: { promptTokenCount: 1000, cachedContentTokenCount: 500, candidatesTokenCount: 200, totalTokenCount: 1200, quotaUnitsConsumedWtu: 12.5, estimatedPaygCostUsd: 0.04 } },
              },
            ],
          },
        };
      }
      if (u.hostname === 'firestore.googleapis.com' && p.endsWith('/status/service')) {
        return {
          status: 200,
          json: {
            fields: {
              mode: { stringValue: 'monitor' },
              enforcementBackend: { stringValue: 'auto' },
              billingTimezone: { stringValue: 'America/Los_Angeles' },
              monthlyCapUsd: { doubleValue: 50 },
              weeklyQuotaCapUsd: { doubleValue: 15 },
              adminUnblockEnabled: { booleanValue: true },
              updatedAt: { timestampValue: todayIso },
            },
          },
        };
      }
      if (u.hostname === 'firestore.googleapis.com' && p.endsWith('/usage')) {
        return {
          status: 200,
          json: {
            documents: [
              {
                name: `projects/sample-project-01/databases/agy-spend-caps/documents/usage/${curMonth}_alice@agency.gov`,
                fields: {
                  user: { stringValue: 'alice@agency.gov' },
                  month: { stringValue: curMonth },
                  usd: { doubleValue: 12.5 },
                  inQuotaUsd: { doubleValue: 4.25 },
                  weeklyInQuotaUsd: { doubleValue: 4.25 },
                  overageUsd: { doubleValue: 8.25 },
                  thirdPartyUsd: { doubleValue: 3.0 },
                  resetOffsetMonthlyUsd: { doubleValue: 2.0 },
                  effectiveMonthlyUsd: { doubleValue: 10.5 },
                  wtu: { doubleValue: 30 },
                  tokens: { integerValue: '50000' },
                  calls: { integerValue: '15' },
                  state: { stringValue: 'ok' },
                },
              },
            ],
          },
        };
      }
      if (u.hostname === 'monitoring.googleapis.com' && p.endsWith('/timeSeries')) {
        const filter = u.searchParams.get('filter') || '';
        if (filter.includes('enterprise_plus_pp_weekly_regional/net_usage')) {
          return {
            status: 200,
            json: {
              timeSeries: [
                {
                  metric: { labels: { regional_location: 'global', window_start_time: String(expiredWindowStartSec) } },
                  points: [{ interval: { endTime: todayIso }, value: { int64Value: '9999999' } }],
                },
                {
                  metric: { labels: { regional_location: 'global', window_start_time: String(activeWindowStartSec) } },
                  points: [{ interval: { endTime: todayIso }, value: { int64Value: '1500000' } }],
                },
              ],
            },
          };
        }
        if (filter.includes('enterprise_plus_pp_weekly_regional/limit')) {
          return {
            status: 200,
            json: {
              timeSeries: [
                {
                  metric: { labels: { regional_location: 'global' } },
                  points: [{ interval: { endTime: todayIso }, value: { int64Value: '75000000' } }],
                },
              ],
            },
          };
        }
        return { status: 200, json: { timeSeries: [] } };
      }
      return { status: 404, json: { error: { message: 'Not found' } } };
    };

    const res = await fetchLiveProjectDashboards('sample-project-01', 30, {
      tokenResolver: async () => ({ token: 'mock-test-token-1234567890123456', source: 'cloud-run-metadata' }),
      httpRequester: fakeHttp,
    });

    assert.equal(res.ok, true);
    assert.equal(res.snapshot.funnel.provisioned, 60);
    assert.equal(res.snapshot.funnel.active, 2);
    assert.equal(res.snapshot.funnel.mau, 1);
    assert.equal(res.snapshot.dataStores.length, 1);
    assert.equal(res.snapshot.dataStores[0].sdpProtected, true);
    assert.equal(res.snapshot.security.primitiveRoles, 2);
    assert.equal(res.snapshot.security.cloudRunServices.length, 2);
    assert.equal(res.snapshot.security.defaultComputeSaServices, 1);
    assert.equal(res.snapshot.devTools.totalOtelSpans, 120);
    assert.equal(res.snapshot.tokenomics.baicTokenomics.sourceMode, 'cloud-logging-entries');
    assert.equal(res.snapshot.tokenomics.baicTokenomics.perUserBreakdown[0].cacheHitPct, 50);
    assert.equal(res.snapshot.tokenomics.userCaps.available, true);
    assert.equal(res.snapshot.tokenomics.userCaps.mode, 'monitor');
    assert.equal(res.snapshot.tokenomics.userCaps.enforcementBackend, 'auto');
    assert.equal(res.snapshot.tokenomics.userCaps.billingTimezone, 'America/Los_Angeles');
    assert.equal(res.snapshot.tokenomics.userCaps.weeklyCapUsd, 15);
    assert.equal(res.snapshot.tokenomics.userCaps.adminUnblockEnabled, true);
    assert.equal(res.snapshot.tokenomics.userCaps.rows.length, 1);
    assert.equal(res.snapshot.tokenomics.userCaps.rows[0].weeklyInQuotaUsd, 4.25);
    assert.equal(res.snapshot.tokenomics.userCaps.rows[0].monthlyOverageUsd, 8.25);
    assert.equal(res.snapshot.tokenomics.userCaps.rows[0].thirdPartyUsd, 3);
    assert.equal(res.snapshot.tokenomics.userCaps.rows[0].resetOffsetUsd, 2);
    assert.equal(res.snapshot.tokenomics.userCaps.rows[0].effectiveMeterUsd, 10.5);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.ok, true);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.enterprisePlus.netUsageWtu, 1500000);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.enterprisePlus.limitWtu, 75000000);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.enterprisePlus.usedPct, 2);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.enterprisePlus.expiredWindowCount, 1);
    assert.equal(res.snapshot.tokenomics.orgWtuPool.enterpriseStandard.available, false);
    assert.equal(res.snapshot.privacyNotice, "Metadata-only logging (no prompts, code or responses; includes each user's email)");

    assert.ok(bqPayloadSeen, 'Expected BigQuery REST call');
    assert.equal(bqPayloadSeen.maximumBytesBilled, String(BQ_MAX_BYTES_BILLED));
    assert.equal(bqPayloadSeen.parameterMode, 'NAMED');
    assert.equal(bqPayloadSeen.useLegacySql, false);
  });

  it('aggregates BAIC logs and parses Firestore status/usage helpers cleanly', () => {
    const agg = aggregateBaicLoggingEntries([
      {
        labels: { user_id: 'user:test@agency.gov', model: 'gemini-3.8-flash', model_provider: 'Google' },
        jsonPayload: { metadata: { promptTokenCount: 200, cachedContentTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 250 } },
      },
    ]);
    assert.equal(agg.perUser[0].user, 'test@agency.gov');
    assert.equal(agg.perUser[0].cacheHitPct, 50);

    const st = parseUserCapsStatusDoc({ ok: true, data: { fields: { mode: { stringValue: 'enforce' }, monthlyCapUsd: { integerValue: '75' } } } });
    assert.equal(st.mode, 'enforce');
    assert.equal(st.monthlyCapUsd, 75);

    const rows = parseUserCapsDocuments({ ok: true, data: { documents: [] } }, '2026-12');
    assert.deepEqual(rows, []);
  });

  it('parses ratev2 WTU pools accurately, filtering expired 7d windows for Plus and Standard independently', () => {
    const nowMs = Date.parse('2026-12-17T21:00:00Z');
    const nowSec = Math.floor(nowMs / 1000);
    const expiredStart = nowSec - RATEV2_WTU_WINDOW_SECONDS - 60; // expired 1 minute ago
    const exactBoundary = nowSec - RATEV2_WTU_WINDOW_SECONDS; // window_start_time + 7d === now (expired!)
    const activeStart1 = nowSec - 3 * 86400; // resets in 4d
    const activeStart2 = nowSec - 1 * 86400; // resets in 6d

    const plusUsage = [
      { metric: { labels: { regional_location: 'global', window_start_time: String(expiredStart) } }, points: [{ interval: { endTime: '2026-12-17T20:00:00Z' }, value: { int64Value: '5000000' } }] },
      { metric: { labels: { regional_location: 'global', window_start_time: String(exactBoundary) } }, points: [{ interval: { endTime: '2026-12-17T20:59:00Z' }, value: { int64Value: '1000000' } }] },
      {
        metric: { labels: { regional_location: 'global', window_start_time: String(activeStart1) } },
        points: [
          { interval: { endTime: '2026-12-16T12:00:00Z' }, value: { int64Value: '400000' } },
          { interval: { endTime: '2026-12-17T20:55:00Z' }, value: { int64Value: '850600' } },
        ],
      },
      { metric: { labels: { regional_location: 'global', window_start_time: String(activeStart2) } }, points: [{ interval: { endTime: '2026-12-17T20:55:00Z' }, value: { int64Value: '400' } }] },
    ];
    const plusLimit = [
      { metric: { labels: { regional_location: 'global' } }, points: [{ interval: { endTime: '2026-12-17T20:55:00Z' }, value: { int64Value: '75000000' } }] },
    ];

    const plusPool = parseRatev2WtuPool(plusUsage, plusLimit, { tierId: 'enterprise_plus', label: 'Enterprise Plus' }, nowMs);
    assert.equal(plusPool.available, true);
    assert.equal(plusPool.expiredWindowCount, 2);
    assert.equal(plusPool.activeWindowCount, 2);
    assert.equal(plusPool.netUsageWtu, 851000);
    assert.equal(plusPool.limitWtu, 75000000);
    assert.equal(plusPool.remainingWtu, 74149000);
    assert.equal(plusPool.usedPct, 1.13);
    assert.equal(plusPool.resetAt, new Date((activeStart1 + RATEV2_WTU_WINDOW_SECONDS) * 1000).toISOString());

    const stdUsage = [
      { metric: { labels: { regional_location: 'us', window_start_time: String(activeStart2) } }, points: [{ interval: { endTime: '2026-12-17T20:55:00Z' }, value: { int64Value: '2500000' } }] },
    ];
    const stdLimit = [
      { metric: { labels: { regional_location: 'us' } }, points: [{ interval: { endTime: '2026-12-17T20:55:00Z' }, value: { int64Value: '10000000' } }] },
    ];
    const stdPool = parseRatev2WtuPool(stdUsage, stdLimit, { tierId: 'enterprise_standard', label: 'Enterprise Standard' }, nowMs);
    assert.equal(stdPool.available, true);
    assert.equal(stdPool.usedPct, 25);
    assert.equal(stdPool.resetAt, new Date((activeStart2 + RATEV2_WTU_WINDOW_SECONDS) * 1000).toISOString());
  });

  it('filters Firestore spend-cap documents by America/Los_Angeles (PT) billing month and handles v1 + v2 schemas', () => {
    // 2026-12-01T02:00:00Z is 2026-11-30 18:00 PST -> still 2026-11 in America/Los_Angeles!
    const novPtMs = Date.parse('2026-12-01T02:00:00Z');
    assert.equal(formatBillingMonth(novPtMs, 'America/Los_Angeles'), '2026-11');
    assert.equal(formatBillingMonth(Date.parse('2026-12-01T09:00:00Z'), 'America/Los_Angeles'), '2026-12');

    const docsRes = {
      ok: true,
      data: {
        documents: [
          {
            name: 'projects/p/databases/agy-spend-caps/documents/usage/2026-11_v2user@agency.gov',
            fields: {
              user: { stringValue: 'v2user@agency.gov' },
              principal: { stringValue: 'principal://iam.googleapis.com/locations/global/workforcePools/entrapf/subject/v2user@agency.gov' },
              principalKind: { stringValue: 'wif' },
              month: { stringValue: '2026-11' },
              usd: { doubleValue: 42.5 },
              weeklyInQuotaUsd: { doubleValue: 12.0 },
              overageUsd: { doubleValue: 30.5 },
              thirdPartyUsd: { doubleValue: 5.0 },
              resetOffsetMonthlyUsd: { doubleValue: 10.0 },
              effectiveMonthlyUsd: { doubleValue: 32.5 },
              capReason: { stringValue: 'monthly' },
              state: { stringValue: 'capped' },
              wtu: { integerValue: '500000' },
              tokens: { integerValue: '900000' },
              calls: { integerValue: '30' },
            },
          },
          {
            name: 'projects/p/databases/agy-spend-caps/documents/usage/2026-11_v1user@agency.gov',
            fields: {
              user: { stringValue: 'v1user@agency.gov' },
              month: { stringValue: '2026-11' },
              usd: { doubleValue: 5.25 },
              state: { stringValue: 'cooldown' },
              wtu: { integerValue: '10000' },
              tokens: { integerValue: '20000' },
              calls: { integerValue: '3' },
            },
          },
          {
            name: 'projects/p/databases/agy-spend-caps/documents/usage/2026-12_nextmonth@agency.gov',
            fields: {
              user: { stringValue: 'nextmonth@agency.gov' },
              month: { stringValue: '2026-12' },
              usd: { doubleValue: 99.0 },
              state: { stringValue: 'capped' },
            },
          },
        ],
      },
    };

    const parsed = parseUserCapsDocuments(docsRes, '', { billingTimezone: 'America/Los_Angeles', nowMs: novPtMs });
    assert.equal(parsed.length, 2, 'Expected only 2026-11 PT cycle documents');
    assert.equal(parsed[0].user, 'v2user@agency.gov');
    assert.equal(parsed[0].isV2, true);
    assert.equal(parsed[0].principalKind, 'wif');
    assert.equal(parsed[0].weeklyInQuotaUsd, 12);
    assert.equal(parsed[0].monthlyOverageUsd, 30.5);
    assert.equal(parsed[0].thirdPartyUsd, 5);
    assert.equal(parsed[0].resetOffsetUsd, 10);
    assert.equal(parsed[0].effectiveMeterUsd, 32.5);
    assert.equal(parsed[0].capReason, 'Monthly');

    assert.equal(parsed[1].user, 'v1user@agency.gov');
    assert.equal(parsed[1].isV2, false);
    assert.equal(parsed[1].weeklyInQuotaUsd, null);
    assert.equal(parsed[1].monthlyOverageUsd, null);
    assert.equal(parsed[1].resetOffsetUsd, 0);
    assert.equal(parsed[1].effectiveMeterUsd, 5.25);
    assert.equal(parsed[1].capReason, 'Cooldown');
  });
});
