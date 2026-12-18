#!/usr/bin/env node
/**
 * WV Admin Center Sidecar Backend (`main.mjs`) — v1.7.3
 * Runs on Antigravity Desktop's built-in Node runtime via `sidecar_sdk` (zero npm packages, zero TCP ports).
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-WV-ADMIN
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { buildInlinedSidecarHtml } from './sidecar_html_inliner.mjs';
import {
  fetchLiveProjectDashboards,
  getCorpCaInfo,
  httpsJsonRequest,
} from './gcp_live_dashboards.mjs';
import {
  closeLiveSession,
  getLiveCapabilityStatus,
  pollLiveSession,
  pushLiveMicAudio,
  sendLiveTextTurn,
  startLiveSession,
  writeLivePrefs,
} from './vertex_live_bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const DATA_ROOT = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'wv-admin');
const AUDIT_FILE = path.join(DATA_ROOT, 'audit', 'admin_audit_log.md');
const CONFIG_FILE = path.join(DATA_ROOT, 'admin_config.json');
const PREFS_FILE = path.join(DATA_ROOT, 'admin_prefs.json');
const TASKS_FILE = path.join(DATA_ROOT, 'admin_tasks.json');
const CUSTOM_PROMPTS_FILE = path.join(DATA_ROOT, 'custom_prompts.json');
const ANNOUNCEMENTS_CACHE_FILE = path.join(DATA_ROOT, 'announcements_cache.json');
const SNAPSHOTS_DIR = path.join(DATA_ROOT, 'snapshots');
const HANDOFF_FILE = path.join(DATA_ROOT, 'handoff', 'agency_layer3_config.json');
const HANDOFF_MD_FILE = path.join(DATA_ROOT, 'handoff', 'antigravity_templates_config.md');

const PINNED_RELEASE_TAG = 'wv-admin-v1.7.3';
const ALLOWED_GITHUB_HOST = 'raw.githubusercontent.com';
const REMOTE_ANNOUNCEMENTS_URL =
  `https://${ALLOWED_GITHUB_HOST}/peterfishergcp/gps-ai-hub/${PINNED_RELEASE_TAG}/projects/wv-admin-suite/admin-announcements.json`;

// Strict GCP Project ID format (6-30 chars: lowercase letter start, lowercase/digits/hyphens, alphanumeric end)
const GCP_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const REGION_RE = /^[a-z]+-[a-z]+[0-9]+$/;
const ALLOWED_TABS = new Set(['admin', 'playbooks', 'dashboards', 'security', 'tokenomics', 'permissions', 'mdm']);
const ALLOWED_BADGES = new Set(['NEW', 'ACTION', 'GUARDRAIL', 'INFO', 'RELEASE']);

function isValidProjectId(pid) {
  return typeof pid === 'string' && GCP_PROJECT_ID_RE.test(pid.trim());
}

function isValidRegion(reg) {
  return typeof reg === 'string' && REGION_RE.test(reg.trim());
}

const DEFAULT_CONFIG = {
  projectId: '',
  region: 'us-east4',
  domain: '<YOUR_DOMAIN>',
  groupEmail: 'wv-cloudrun-deployers@<YOUR_DOMAIN>',
  runtimeSa: 'wvapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com',
  accessMode: 'iap',
  profile: 'strict-least-privilege',
  recentProjects: []
};

const DEFAULT_PREFS = {
  dismissedWhatsNewId: ''
};

const WHATS_NEW_BANNER = {
  id: 'wv-admin-2026-12-18-v1-7-3',
  badge: 'Browser-Only Dashboards · v1.7.3',
  date: '2026-12-18',
  title: 'WV Admin Center v1.7.3 - Browser-Only Cloud Run + IAP Dashboards (/admin-deploy-dashboards)',
  body: 'Bundles the zero-dependency read-only Admin Dashboards Cloud Run + IAP app (7 live tabs, Cloud Monitoring ratev2 7-day WTU countdowns, Spend-Cap v2 PT telemetry, and aligned opt-in 1-click Unblock) so IT Admins get live dashboards in Chrome/Edge with zero local gcloud or proxy setup.',
  ctaLabel: 'Deploy Browser Dashboard \u2192',
  targetTab: 'playbooks',
  playbookId: 'admin-deploy-dashboards'
};

const DEFAULT_TASKS = [
  {
    id: 'task-bootstrap',
    prio: 'P0',
    title: 'Run dry-run strict least-privilege Cloud Run + IAP project bootstrap',
    desc: 'Verify APIs, shared wvapp-runtime SA, Org Policies, and Day-2 deployer Security Group bindings (zero owner/editor).',
    actionLabel: 'Preview & Run',
    playbookId: 'admin-project-bootstrap',
    done: false
  },
  {
    id: 'task-iam-audit',
    prio: 'P0',
    title: 'Run 5-point IAM, Service Account key & Cloud Run IAP drift audit',
    desc: 'Confirm zero roles/owner or roles/editor drift, zero user-managed SA keys, and zero public Cloud Run services.',
    actionLabel: 'Preview & Run',
    playbookId: 'admin-iam-drift-audit',
    done: false
  },
  {
    id: 'task-model-check',
    prio: 'P1',
    title: 'Check active agents via Cloud Trace _AllSpans before model retirements',
    desc: 'Inventory pinned agents before disabling deprecated Gemini models in Feature Management.',
    actionLabel: 'Preview & Run',
    playbookId: 'admin-model-lifecycle',
    done: false
  },
  {
    id: 'task-layer3-config',
    prio: 'P1',
    title: 'Export Layer 3 agency-config.json (MDM / Antigravity Templates) for end users',
    desc: 'Enable builders to run /deploy-cloudrun using your pre-bound wvapp-runtime SA and IAP defaults.',
    actionLabel: 'Open Permissions',
    targetTab: 'permissions',
    done: false
  }
];

const PLAYBOOKS = [
  {
    id: 'admin-project-bootstrap',
    title: 'Project Cloud Run + IAP Bootstrap',
    category: 'Setup & Provisioning',
    risk: 'Dry-Run + Confirm',
    roles: 'Project IAM Admin / Groups Admin',
    summary: 'Enable Cloud Run, IAP & Data APIs, create wvapp-runtime SA, apply strict least-privilege Security Group bindings + Org Policies (0 owner/editor), and generate Layer 3 config.',
    prompt: '/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the strict least-privilege dry-run provisioning plan for wvapp-runtime and wv-cloudrun-deployers (do NOT execute mutations until I confirm).'
  },
  {
    id: 'admin-iam-drift-audit',
    title: 'IAM & Cloud Run Drift Audit',
    category: 'Security & Permissions',
    risk: 'Read-Only',
    roles: 'Viewer / Security Reviewer',
    summary: 'Scan project IAM, Service Account JSON keys, and Cloud Run services for roles/owner, roles/editor, default Compute SA, unauthenticated endpoints, and inline secret env vars.',
    prompt: '/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP security posture audit on project <YOUR_PROJECT_ID> and print a severity scorecard.'
  },
  {
    id: 'admin-wif-entra-setup',
    title: 'Entra ID WIF Pool & IAP Setup',
    category: 'Security & Permissions',
    risk: 'Dry-Run + Confirm',
    roles: 'Org Workforce Pool Admin + Entra Admin',
    summary: 'Configure a dedicated 1-provider Microsoft Entra ID WIF pool (CODE flow via Secret Manager, lowercase email/UPN subject, attribute.as_user_identifier_1, >200-group fix, Error 701 guard).',
    prompt: '/admin-wif-entra-setup List existing Workforce Identity Pools for project <YOUR_PROJECT_ID> org read-only, check provider counts to prevent IAP Error 701, and draft a dedicated 1-provider Entra ID setup plan.'
  },
  {
    id: 'admin-model-lifecycle',
    title: 'Model Deprecation Impact Check',
    category: 'Configurations & Governance',
    risk: 'Read-Only',
    roles: 'Logging / Trace Viewer + GE Admin',
    summary: 'Run Cloud Trace Log Analytics (_AllSpans) SQL to inventory active agents pinned to a Gemini model before disabling it in Feature Management, with Auto & rollback guidance.',
    prompt: '/admin-model-lifecycle Generate and walk me through the read-only Cloud Trace _AllSpans SQL check for project <YOUR_PROJECT_ID> to identify active agents pinned to a Gemini model before disabling it.'
  },
  {
    id: 'wv-admin-update',
    title: 'Incremental Admin Suite Sync',
    category: 'Configurations & Governance',
    risk: 'Local Config Sync',
    roles: 'Local Admin',
    summary: 'Refresh WV Admin Center playbooks and UI in <1 second from pinned release tag wv-admin-v1.7.3 via SHA-256 diff over HTTPS 443 (path-confined, zero git) while preserving audit logs and configs.',
    prompt: '/wv-admin-update Check for updates to WV Admin Center with --dry-run first and summarize any changed playbooks or UI files.'
  },
  {
    id: 'admin-sharepoint-preflight',
    title: 'SharePoint Day-0 Pre-Flight',
    category: 'Data Connectors & MCP',
    risk: 'Read-Only',
    roles: 'SharePoint Admin (Read-Only)',
    summary: 'Generate the 5-section read-only Windows PowerShell diagnostic (_api/web nested SPWeb subsite check, Sites.Selected Read-first audit, Federated Credentials, recursivelyCrawlNestedSites, eeeu_enabled).',
    prompt: '/admin-sharepoint-preflight Generate the 5-section read-only Windows PowerShell Day-0 SharePoint Data Ingestion pre-flight script and decision checklist for our target library.'
  },
  {
    id: 'admin-adoption-dashboard',
    title: 'Project Adoption & IAM Dashboard',
    category: 'Analytics & Dashboards',
    risk: 'Read-Only',
    roles: 'Viewer / BigQuery Job User (optional)',
    summary: 'Collect read-only project metrics (Provisioned -> Active -> MAU funnel, Developer Tools telemetry, Spend, Users, Data Stores, IAM hygiene) and write directly to ~/.gemini/antigravity/plugin_data/wv-admin/snapshots/.',
    prompt: '/admin-adoption-dashboard Collect read-only adoption, developer metrics, Cloud Run IAP, and IAM hygiene telemetry for project <YOUR_PROJECT_ID> and write the verified JSON snapshot directly to ~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json.'
  },
  {
    id: 'admin-user-spend-caps',
    title: 'Per-User Spend Caps (Reseller Option)',
    category: 'Tokenomics & Billing',
    risk: 'Read-Only Discovery / Explicit Confirm',
    roles: 'Project Owner + Deny Admin + Group Creator',
    summary: 'Server-side cap, applied within minutes, for reseller-billed projects: logging sink -> Pub/Sub -> Cloud Run -> Firestore -> IAM deny policy (stores user email & usage totals; never prompts, code or responses).',
    prompt: '/admin-user-spend-caps Run read-only discovery (check inference_response logs, warn if jsonPayload.output is present, list existing deny policies, verify roles/iam.denyAdmin) and walk me through dry-run deployment from assets/spend-cap/README.md starting in ENFORCEMENT_MODE=monitor.'
  },
  {
    id: 'admin-mdm-policy',
    title: 'Antigravity GA MDM Policy (admin_settings.json)',
    category: 'Configurations & Governance',
    risk: 'Read-Only / Explicit OS Confirm',
    roles: 'Endpoint MDM Admin (Jamf / Intune / Linux)',
    summary: 'Build, schema-validate, and roll out fail-closed Antigravity Desktop admin_settings.json (consumer Gmail block, WIF & GCP pinning, Marketplace Lock, Metadata-only logging check) with post-demo rollback commands.',
    prompt: '/admin-mdm-policy Check read-only whether any OS admin_settings.json exists, then help me validate a safe Antigravity MDM pilot plan with rollback commands for project <YOUR_PROJECT_ID>.'
  },
  {
    id: 'admin-deploy-dashboards',
    title: 'Browser-Only Cloud Run + IAP Dashboards',
    category: 'Analytics & Dashboards',
    risk: 'Dry-Run + Confirm',
    roles: 'Cloud Run Admin + IAP Admin',
    summary: 'Deploy the bundled zero-dependency Node 22+ read-only Admin Dashboards app on Cloud Run + IAP (admin-dashboards-ro SA with roles/viewer + serviceUsageConsumer only, ratev2 WTU countdowns, Spend-Cap v2 telemetry, and aligned opt-in 1-click Unblock) — zero local gcloud or proxy setup for admins.',
    prompt: '/admin-deploy-dashboards Run read-only discovery for project <YOUR_PROJECT_ID> (region <YOUR_REGION>) and print the dry-run Cloud Run + IAP deployment plan and rollback commands from assets/admin-dashboards/README.md (do NOT execute mutations until I confirm).'
  }
];

const ALLOWED_SKILL_IDS = new Set(PLAYBOOKS.map((p) => p.id));
const PLAYBOOK_BY_ID = new Map(PLAYBOOKS.map((p) => [p.id, p]));

const ROLE_TIERS = [
  // Tier 1: Strict Least-Privilege Default (Production & Hardened Zone 2)
  { role: 'roles/run.developer', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Deploy and update Cloud Run revisions without modifying IAM policies or making services public' },
  { role: 'roles/cloudbuild.builds.editor', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Submit & cancel remote gcloud run deploy --source . builds' },
  { role: 'roles/artifactregistry.writer', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Push container images to the pre-created cloud-run-source-deploy repository (repo-scoped)' },
  { role: 'roles/iam.serviceAccountUser (on wvapp-runtime ONLY)', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Resource-scoped actAs ONLY on the single pre-bound wvapp-runtime account - never project-wide' },
  { role: 'roles/serviceusage.serviceUsageConsumer', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Consume IT-enabled APIs & quota' },
  { role: 'roles/logging.viewer', tier: 'strict', group: 'Strict Least-Privilege Default (Day-2 Deployer)', scope: 'Inspect Cloud Build & Cloud Run logs' },
  { role: 'Org Policy: constraints/run.allowedIngress', tier: 'strict', group: 'Mandatory Org Policy Guardrails', scope: 'Restrict Cloud Run ingress to internal / load-balancer-only so deployers cannot expose public services' },
  { role: 'Org Policy: constraints/iam.allowedPolicyMemberDomains', tier: 'strict', group: 'Mandatory Org Policy Guardrails', scope: 'Domain Restricted Sharing - blocks allUsers / allAuthenticatedUsers and external accounts' },

  // Tier 2: Optional Self-Service Sandbox Roles (Zone 2 Non-Production Only)
  { role: 'roles/datastore.user', tier: 'sandbox', group: 'Optional Self-Service Sandbox (Zone 2 Non-Prod Only)', scope: 'Read/write documents in sandbox Firestore DB (non-PII synthetic/internal data only)' },
  { role: 'roles/bigquery.jobUser', tier: 'sandbox', group: 'Optional Self-Service Sandbox (Zone 2 Non-Prod Only)', scope: 'Execute read-only parameterized BigQuery queries with maximumBytesBilled caps' },
  { role: 'roles/bigquery.dataViewer (dataset-scoped)', tier: 'sandbox', group: 'Optional Self-Service Sandbox (Zone 2 Non-Prod Only)', scope: 'Read curated non-PII BigQuery datasets (bind per dataset, never project-wide dataOwner)' },
  { role: 'roles/storage.objectUser (staging bucket ONLY)', tier: 'sandbox', group: 'Optional Self-Service Sandbox (Zone 2 Non-Prod Only)', scope: 'Bucket-scoped source upload for Cloud Build (never project-wide storage.admin)' },
  { role: 'roles/secretmanager.secretAccessor (named secrets ONLY)', tier: 'sandbox', group: 'Optional Self-Service Sandbox (Zone 2 Non-Prod Only)', scope: 'Secret-level read access only (never project-wide secretmanager.admin for deployers)' },

  // Tier 3: IT Admin Bootstrap-Only / Break-Glass JIT (Never Permanent Deployer Group)
  { role: 'roles/iap.admin', tier: 'bootstrap', group: 'IT Admin Bootstrap-Only (JIT / PAM Time-Bound)', scope: 'Configure IAP and bind roles/iap.httpsResourceAccessor during Day-0 setup only' },
  { role: 'roles/iam.serviceAccountAdmin', tier: 'bootstrap', group: 'IT Admin Bootstrap-Only (JIT / PAM Time-Bound)', scope: 'Create/disable dedicated runtime SAs during bootstrap - never granted to end-user deployer groups' },
  { role: 'roles/run.admin', tier: 'bootstrap', group: 'IT Admin Bootstrap-Only (JIT / PAM Time-Bound)', scope: 'Initial Cloud Run service IAM policy setup / emergency teardown by IT admins only' },
  { role: 'roles/secretmanager.admin', tier: 'bootstrap', group: 'IT Admin Bootstrap-Only (JIT / PAM Time-Bound)', scope: 'Create/rotate OAuth & DB secrets via Secret Manager - IT/Security admins only' }
];

function buildDefaultSnapshot(projectId, region) {
  const pid = projectId || 'your-project-id';
  const dom = 'agency.wv.gov';
  return {
    projectId: pid,
    region: region || 'us-east4',
    sampleData: true,
    generatedAt: '2026-12-06',
    auditCompleted: false,
    timeRange: 'Last 7 days (PT)',
    funnel: { provisioned: 5660, active: 1558, mau: 1332 },
    zones: { zone1LocalPreviews: 412, zone2InternalApps: 18, zone3StagingGraduates: 4 },
    devTools: {
      hau: 184,
      dau: 486,
      wau: 1124,
      mau: 1332,
      hauSeries: [92, 118, 145, 162, 178, 184, 176],
      dauSeries: [320, 365, 410, 442, 468, 486, 479],
      wauSeries: [740, 825, 910, 985, 1060, 1124, 1124],
      mauSeries: [980, 1055, 1120, 1190, 1255, 1304, 1332],
      totalTokensSum: '2.947M',
      contextCacheHitPct: 92,
      dailyTokensSeries: [1.12, 1.48, 1.89, 2.24, 2.58, 2.86, 2.95],
      cacheHitSeries: [84, 87, 89, 90, 91, 92, 92],
      tokensByType: { cachedPct: 86, inputPct: 10, outputPct: 4 },
      tokensByQuota: { pooledPct: 96, paygoPct: 4 },
      dailyApiCalls: 58,
      dailyToolCalls: 84,
      dailyToolCallsAccepted: 78,
      apiCallsSeries: [18, 32, 44, 51, 56, 58, 58],
      toolCallsSeries: [24, 46, 62, 74, 80, 84, 84],
      toolAcceptedSeries: [22, 43, 58, 69, 75, 78, 78],
      topSkills: [
        { name: '/wv-dashboard', calls: 4280, pct: 100 },
        { name: '/wv-sheets-pro', calls: 3140, pct: 73 },
        { name: '/doc-design', calls: 2690, pct: 63 },
        { name: '/deploy-cloudrun', calls: 1520, pct: 36 },
        { name: '/foia-expert', calls: 1185, pct: 28 }
      ]
    },
    usageSpend: {
      location: 'us',
      dailyResetNote: 'Per-day quotas reset at midnight PT; per-week Coding Tools (Antigravity) quotas reset on a rolling 7-day timer.',
      monthlyBudgetFloorUsd: 3500,
      mtdSpendUsd: 1842,
      projectedMonthEndUsd: 2610,
      costPerActiveBuilderUsd: 1.38,
      pooledLayers: [
        {
          layer: 'Foundational Engagement Layer',
          items: [
            { name: 'Assistant and Search', used: 2480, limit: 8000, unit: 'queries / day' },
            { name: 'Video', used: 18, limit: 120, unit: 'videos / day' },
            { name: 'Image', used: 96, limit: 400, unit: 'images / day' },
            { name: 'Deep research', used: 112, limit: 400, unit: 'queries / day' }
          ]
        },
        {
          layer: '1:1 Personal Agents',
          items: [
            { name: 'No-code Agents', used: 84, limit: 400, unit: 'agents / day' }
          ]
        },
        {
          layer: 'Coding Tools',
          items: [
            { name: 'Antigravity', used: 62, limit: 150, unit: 'USD / week', isCurrency: true }
          ]
        }
      ],
      byService: [
        { service: 'Gemini Enterprise Pooled Seats (Included)', costUsd: 0, note: 'Covered by PUPM pool' },
        { service: 'Cloud Run (Zone 2 IAP Apps)', costUsd: 684, note: '18 internal services' },
        { service: 'BigQuery Analytics & Log Views', costUsd: 512, note: 'Read-only maxBytesBilled' },
        { service: 'Vertex AI / Overflow Tokens', costUsd: 428, note: '1P Gemini Frontier' },
        { service: 'Firestore, Cloud SQL & Secret Manager', costUsd: 218, note: 'Zone 2 persistence' }
      ]
    },
    managedUsers: {
      autoAssignLicenses: true,
      autoAssignSubId: 'agency_ge_plus_primary',
      autoUpdateExpired: true,
      subscriptions: [
        { id: 'agency_ge_plus_primary', status: 'Active', tier: 'Gemini Enterprise Plus', total: 2000, assigned: 1410, start: 'Sep 18, 2026', renewal: 'Renews Sep 18, 2027' },
        { id: 'agency_ge_plus_pilot', status: 'Active', tier: 'Gemini Enterprise Plus', total: 250, assigned: 148, start: 'Mar 12, 2026', renewal: 'Renews Mar 12, 2027' },
        { id: 'agency_eval_trial', status: 'Expired', tier: 'Gemini Enterprise Plus', total: 1000, assigned: 0, start: 'Jul 9, 2025', renewal: 'Expired Sep 15, 2025' }
      ],
      users: [
        { email: `policy.director@${dom}`, license: 'Gemini Enterprise Plus (Exp Sep 18, 2027)', assigned: 'Sep 19, 2026', lastUsed: 'Dec 5, 2026', state: 'Active' },
        { email: `budget.lead@${dom}`, license: 'Gemini Enterprise Plus (Exp Sep 18, 2027)', assigned: 'Sep 28, 2026', lastUsed: 'Dec 6, 2026', state: 'Active' },
        { email: `cloud.admin@${dom}`, license: 'Gemini Enterprise Plus (Exp Mar 12, 2027)', assigned: 'Oct 11, 2026', lastUsed: 'Dec 6, 2026', state: 'Active' },
        { email: `grants.analyst@${dom}`, license: 'Gemini Enterprise Plus (Exp Sep 18, 2027)', assigned: 'Nov 3, 2026', lastUsed: 'Dec 1, 2026', state: 'Active' },
        { email: `field.coordinator@${dom}`, license: 'Gemini Enterprise Plus (Exp Sep 18, 2027)', assigned: 'Sep 22, 2026', lastUsed: 'Oct 2, 2026', state: 'Dormant >30d' }
      ],
      cohorts: [
        { group: 'wv-cloudrun-deployers', department: 'Enterprise IT & Builders', provisioned: 640, active: 548, mau: 492 },
        { group: 'finance-budget-analysts', department: 'Budget & Finance', provisioned: 820, active: 412, mau: 368 },
        { group: 'policy-legal-ops', department: 'Policy & Legal Operations', provisioned: 1100, active: 378, mau: 314 },
        { group: 'health-human-services', department: 'Human Services Cohort', provisioned: 1950, active: 138, mau: 98 },
        { group: 'regional-field-staff', department: 'Field Operations', provisioned: 1150, active: 82, mau: 60 }
      ]
    },
    dataStores: [
      { name: 'agency-statutes-and-policy-ds', connector: 'Google Drive / GCS', docs: 14820, aclMode: 'Domain + Entra Groups', syncStatus: 'Healthy', lastSync: '2026-12-06 14:00 UTC' },
      { name: 'sharepoint-knowledge-library', connector: 'SharePoint Online (Fed. Creds)', docs: 42310, aclMode: 'Sites.Selected (Read) + WIF', syncStatus: 'Healthy', lastSync: '2026-12-06 13:45 UTC' },
      { name: 'budget-and-grants-bq-views', connector: 'BigQuery Authorized Views', docs: 185, aclMode: 'Parameterized Read-Only', syncStatus: 'Healthy', lastSync: 'Live Query' },
      { name: 'procurement-rfp-archive', connector: 'SharePoint Online (Nested SPWeb)', docs: 8940, aclMode: 'Pending Pre-Flight Check', syncStatus: 'Review Needed', lastSync: '2026-12-04 09:15 UTC' }
    ],
    security: {
      cmekStatus: 'Configured (Regional KMS)',
      authMode: 'Entra ID WIF (1-Provider Pool)',
      resourceAccessControl: 'IAP + Security Groups',
      primitiveRoles: 0,
      defaultComputeSaServices: 0,
      unauthenticatedServices: 0,
      userManagedSaKeys: 0,
      orgPoliciesEnforced: true,
      wifPoolSingleProvider: true,
      sharepointReadOnly: true,
      cloudRunServices: [
        { name: 'budget-kpi-portal', region: region || 'us-east4', sa: `wvapp-runtime@${pid}.iam.gserviceaccount.com`, auth: 'IAP + Entra Group', status: 'Compliant' },
        { name: 'grant-intake-tracker', region: region || 'us-east4', sa: `wvapp-runtime@${pid}.iam.gserviceaccount.com`, auth: 'IAP + Domain', status: 'Compliant' },
        { name: 'policy-consistency-hub', region: region || 'us-east4', sa: `wvapp-runtime@${pid}.iam.gserviceaccount.com`, auth: 'IAP + Entra Group', status: 'Compliant' }
      ]
    },
    tokenomics: {
      seats: 1558,
      listPupmUsd: 30,
      pooledQuotaUsd: 46740,
      mtdPoolBurnUsd: 19420,
      thinkingMeterUsd: 15180,
      vmSandboxMeterUsd: 4240,
      paygoAboveQuotaEnabled: false,
      allow3pModels: false,
      claudePaygoUsd: 0,
      monthlyCloudFloorUsd: 3500,
      perUserSoftCapUsd: 35,
      thirdPartyModels: [
        { name: 'Claude Opus 5.5 (Max)', enabled: false },
        { name: 'Claude Opus 5.5 (High)', enabled: false },
        { name: 'Claude Opus 5.5 (Medium)', enabled: false },
        { name: 'Claude Opus 5.5 (Low)', enabled: false },
        { name: 'Claude Sonnet 5.5 (Max)', enabled: false },
        { name: 'Claude Sonnet 5.5 (High)', enabled: false },
        { name: 'Claude Sonnet 5.5 (Medium)', enabled: false },
        { name: 'Claude Sonnet 5.5 (Low)', enabled: false }
      ],
      models: [
        { model: 'gemini-3.8-flash', calls: 18420, status: 'GA Recommended (1P)' },
        { model: 'gemini-3.5-flash-lite', calls: 9130, status: 'GA Recommended (1P)' },
        { model: 'gemini-2.5-pro', calls: 1120, status: 'Audit Before Disable' }
      ]
    }
  };
}

function ensureDirs() {
  fs.mkdirSync(path.join(DATA_ROOT, 'audit'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(DATA_ROOT, 'handoff'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(DATA_ROOT, 'dashboards'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true, mode: 0o700 });
}

function detectGcloudConfigs() {
  const found = [];
  let activeName = 'default';
  const dirs = [];
  if (process.env.CLOUDSDK_CONFIG) dirs.push(process.env.CLOUDSDK_CONFIG);
  dirs.push(path.join(os.homedir(), '.config', 'gcloud'));
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'gcloud'));

  let gcloudDir = null;
  for (const d of dirs) {
    try {
      if (d && fs.existsSync(path.join(d, 'configurations'))) {
        gcloudDir = d;
        break;
      }
    } catch {}
  }
  if (!gcloudDir) return { activeConfig: null, configs: [] };

  try {
    const acPath = path.join(gcloudDir, 'active_config');
    if (fs.existsSync(acPath)) activeName = fs.readFileSync(acPath, 'utf-8').trim() || 'default';
  } catch {}

  try {
    const cfgDir = path.join(gcloudDir, 'configurations');
    for (const f of fs.readdirSync(cfgDir).sort()) {
      if (!f.startsWith('config_')) continue;
      const full = path.join(cfgDir, f);
      if (fs.lstatSync(full).isSymbolicLink() || !fs.lstatSync(full).isFile()) continue;
      const name = f.slice('config_'.length);
      const raw = fs.readFileSync(full, 'utf-8');
      let section = '';
      let project = '';
      let account = '';
      let region = '';
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
        const secM = trimmed.match(/^\[([^\]]+)\]$/);
        if (secM) { section = secM[1].toLowerCase(); continue; }
        const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/);
        if (!kv) continue;
        const k = kv[1].toLowerCase();
        const v = kv[2].trim();
        if (section === 'core' && k === 'project') project = v;
        else if (section === 'core' && k === 'account') account = v;
        else if ((section === 'run' || section === 'compute') && k === 'region' && !region) region = v;
      }
      // Strictly validate auto-detected project IDs & regions
      if (isValidProjectId(project)) {
        const safeRegion = isValidRegion(region) ? region : 'us-east4';
        found.push({ name, project, account, region: safeRegion, active: name === activeName });
      }
    }
  } catch {}

  const activeEntry = found.find((c) => c.active) || found[0] || null;
  return { activeConfig: activeEntry, configs: found };
}

function readConfig(gcloudInfo) {
  let saved = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8').replace(/^\uFEFF/, '')) || {};
    }
  } catch {}
  const merged = { ...DEFAULT_CONFIG, ...saved };
  if ((!merged.projectId || !isValidProjectId(merged.projectId)) && gcloudInfo && gcloudInfo.activeConfig && isValidProjectId(gcloudInfo.activeConfig.project)) {
    merged.projectId = gcloudInfo.activeConfig.project;
    if (!saved.region && isValidRegion(gcloudInfo.activeConfig.region)) merged.region = gcloudInfo.activeConfig.region;
    if (!saved.runtimeSa || String(saved.runtimeSa).includes('<YOUR_PROJECT_ID>')) {
      merged.runtimeSa = `wvapp-runtime@${merged.projectId}.iam.gserviceaccount.com`;
    }
    merged.autoDetected = true;
  }
  if (!Array.isArray(merged.recentProjects)) merged.recentProjects = [];
  merged.recentProjects = merged.recentProjects.filter((x) => isValidProjectId(x));
  return merged;
}

function readPrefs() {
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf-8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object') return { ...DEFAULT_PREFS, ...parsed };
    }
  } catch {}
  return { ...DEFAULT_PREFS };
}

function writePrefs(prefs) {
  ensureDirs();
  fs.writeFileSync(PREFS_FILE, JSON.stringify(prefs, null, 2) + '\n', 'utf-8');
}

function writeConfigAndLayer3(cfgObj) {
  ensureDirs();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfgObj, null, 2) + '\n', 'utf-8');
  const p = isValidProjectId(cfgObj.projectId) ? cfgObj.projectId : '<YOUR_PROJECT_ID>';
  const reg = isValidRegion(cfgObj.region) ? cfgObj.region : 'us-east4';
  const dom = String(cfgObj.domain || '<YOUR_DOMAIN>').replace(/^@/, '').replace(/[\r\n]+/g, '').trim();
  const sa = String(cfgObj.runtimeSa || `wvapp-runtime@${p}.iam.gserviceaccount.com`).replace(/[\r\n]+/g, '').trim();

  const layer3 = {
    schemaVersion: '1.0',
    org: {
      displayName: 'State of West Virginia',
      domain: dom
    },
    gcp: {
      defaultProjectId: p,
      allowedProjects: Array.from(new Set([p, ...(cfgObj.recentProjects || [])].filter((x) => isValidProjectId(x)))),
      region: reg,
      accessMode: cfgObj.accessMode || 'iap',
      authorizedPrincipal: cfgObj.groupEmail || `wv-cloudrun-deployers@${dom}`,
      runtimeServiceAccount: sa,
      createServiceAccountIfMissing: false,
      securityProfile: cfgObj.profile || 'strict-least-privilege'
    },
    provenance: {
      creator: 'Peter Fisher',
      watermarkId: 'PF-WV-ADMIN',
      version: '1.7.3'
    }
  };
  const layer3Json = JSON.stringify(layer3, null, 2) + '\n';
  fs.writeFileSync(HANDOFF_FILE, layer3Json, 'utf-8');

  const handoffMd = [
    '# Antigravity Templates - Cloud Run Deployment Config',
    '',
    `* Project ID: ${p}`,
    `* Region: ${reg}`,
    `* Access Mode: ${cfgObj.accessMode || 'iap'}`,
    `* Authorized Principals / Entra Groups (if internal/IAP): group:${cfgObj.groupEmail || 'wv-cloudrun-deployers@' + dom}`,
    `* Runtime Service Account: ${sa}`,
    '* Create Service Account if Missing?: no',
    '',
    '<!-- Provenance: Created by Peter Fisher | PF-WV-ADMIN v1.7.3 -->'
  ].join('\n') + '\n';
  fs.writeFileSync(HANDOFF_MD_FILE, handoffMd, 'utf-8');
  return { layer3Json, handoffMd };
}

function readSnapshot(projectId, region) {
  if (isValidProjectId(projectId)) {
    const snapPath = path.join(SNAPSHOTS_DIR, `${projectId}.json`);
    const resolved = path.resolve(snapPath);
    if (resolved.startsWith(path.resolve(SNAPSHOTS_DIR) + path.sep) && fs.existsSync(resolved) && !fs.lstatSync(resolved).isSymbolicLink()) {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, 'utf-8').replace(/^\uFEFF/, ''));
        if (parsed && typeof parsed === 'object') {
          return { ...buildDefaultSnapshot(projectId, region), ...parsed, projectId, region: region || parsed.region || 'us-east4' };
        }
      } catch {}
    }
  }
  return buildDefaultSnapshot(projectId, region);
}

function readTasks() {
  try {
    if (fs.existsSync(TASKS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf-8').replace(/^\uFEFF/, ''));
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch {}
  return DEFAULT_TASKS.map((t) => ({ ...t }));
}

function writeTasks(tasks) {
  ensureDirs();
  fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks, null, 2) + '\n', 'utf-8');
}

// Strict display-only announcement sanitizer: strips ANY remote prompt text or unknown CTA fields!
function sanitizeAnnouncementsPayload(raw) {
  const safeItems = [];
  const srcList = raw && Array.isArray(raw.announcements) ? raw.announcements : [];
  for (const item of srcList.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
    const title = String(item.title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
    const body = String(item.body || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 420);
    if (!id || !title) continue;
    const badgeRaw = String(item.badge || 'INFO').toUpperCase();
    const badge = ALLOWED_BADGES.has(badgeRaw) ? badgeRaw : 'INFO';
    const targetTab = ALLOWED_TABS.has(String(item.targetTab || '')) ? String(item.targetTab) : '';
    const playbookId = ALLOWED_SKILL_IDS.has(String(item.playbookId || '')) ? String(item.playbookId) : '';
    safeItems.push({
      id,
      date: String(item.date || '').replace(/[^0-9-]/g, '').slice(0, 16),
      kind: String(item.kind || 'Advisory').replace(/[\r\n]+/g, ' ').trim().slice(0, 32),
      badge,
      title,
      body,
      targetTab,
      playbookId
    });
  }
  return {
    version: String((raw && raw.version) || '1.7.3').slice(0, 24),
    updatedAt: String((raw && raw.updatedAt) || '').slice(0, 40),
    announcements: safeItems
  };
}

function readAnnouncements() {
  for (const p of [ANNOUNCEMENTS_CACHE_FILE, path.join(__dirname, 'announcements.json')]) {
    try {
      if (fs.existsSync(p) && !fs.lstatSync(p).isSymbolicLink()) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, ''));
        const clean = sanitizeAnnouncementsPayload(parsed);
        if (clean.announcements.length) return clean;
      }
    } catch {}
  }
  return { version: '1.7.3', updatedAt: '', announcements: [] };
}

function readCustomPrompts() {
  try {
    if (fs.existsSync(CUSTOM_PROMPTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOM_PROMPTS_FILE, 'utf-8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
}

function readAuditTail() {
  try {
    if (fs.existsSync(AUDIT_FILE)) {
      const lines = fs.readFileSync(AUDIT_FILE, 'utf-8').split(/\r?\n/);
      return lines.filter(Boolean).slice(-20);
    }
  } catch {}
  return ['No mutating admin actions logged yet. Approved runs are recorded automatically to admin_audit_log.md.'];
}

async function httpsGetJsonStrict(urlStr, redirectsLeft = 3) {
  let u;
  try { u = new URL(urlStr); } catch { throw new Error('Invalid URL'); }
  if (u.protocol !== 'https:' || u.hostname !== ALLOWED_GITHUB_HOST) {
    throw new Error('Blocked non-HTTPS or disallowed host');
  }
  const res = await httpsJsonRequest(urlStr, {
    method: 'GET',
    headers: { 'User-Agent': 'wv-admin-center/1.7.3' },
    timeoutMs: 10000,
    maxBytes: 262144,
  });
  if (res.status >= 300 && res.status < 400 && res.headers && res.headers.location) {
    if (redirectsLeft <= 0) throw new Error('Too many redirects');
    const nextUrl = new URL(res.headers.location, u).toString();
    return httpsGetJsonStrict(nextUrl, redirectsLeft - 1);
  }
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(String(res.rawText || '').replace(/^\uFEFF/, ''));
}

function getSharedLiveStateDir() {
  const onboardingDir = path.join(os.homedir(), '.gemini', 'config', 'plugin_data', 'wv-onboarding');
  if (fs.existsSync(path.join(onboardingDir, 'live_prefs.json'))) {
    return onboardingDir;
  }
  try {
    fs.mkdirSync(onboardingDir, { recursive: true, mode: 0o700 });
    return onboardingDir;
  } catch {}
  ensureDirs();
  return DATA_ROOT;
}

let cachedMascotUri = null;
function getMascotDataUri() {
  if (cachedMascotUri !== null) return cachedMascotUri;
  const p = path.join(__dirname, 'assets', 'clawy_mascot.png');
  try {
    const st = fs.lstatSync(p);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      cachedMascotUri = 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
      return cachedMascotUri;
    }
  } catch {}
  cachedMascotUri = '';
  return '';
}

function collectAdminLivePool() {
  return PLAYBOOKS.map((pb) => ({
    id: pb.id,
    command: '/' + pb.id,
    title: pb.title,
    subtitle: pb.summary,
    categoryLabel: pb.category,
    prompt: pb.prompt,
  }));
}

function matchAdminPlaybooks(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const stop = new Set(['the', 'and', 'for', 'with', 'how', 'can', 'what', 'which', 'help', 'helps', 'skill', 'skills', 'playbook', 'playbooks', 'need', 'want', 'this', 'that', 'from']);
  const tokens = q.replace(/[^a-z0-9/_-]+/g, ' ').split(/\s+/).filter((t) => t.length >= 2 && !stop.has(t));
  return collectAdminLivePool()
    .map((s) => {
      const hay = [s.id, s.command, s.title, s.subtitle, s.categoryLabel, s.prompt].join(' ').toLowerCase();
      let score = hay.includes(q) ? 10 : 0;
      for (const tok of tokens) {
        if (s.id.includes(tok) || s.command.includes(tok)) score += 5;
        else if (s.title.toLowerCase().includes(tok)) score += 3;
        else if (hay.includes(tok)) score += 1;
      }
      return { skill: s, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => ({
      id: x.skill.id,
      command: x.skill.command,
      title: x.skill.title,
      subtitle: x.skill.subtitle,
      categoryLabel: x.skill.categoryLabel,
    }));
}

const app = new SidecarApp();
const DEFAULT_CONVERSATION_MODEL = 'gemini-4-neon-medium';
if (typeof app.startConversation === 'function') {
  const baseStartConversation = app.startConversation.bind(app);
  app.startConversation = (message, opts = {}) =>
    baseStartConversation(message, {
      ...(opts && typeof opts === 'object' ? opts : {}),
      model: opts && opts.model ? opts.model : DEFAULT_CONVERSATION_MODEL,
    });
}

app.page('/', () => buildInlinedSidecarHtml(__dirname, ['wv_showcase_ui.js', 'mdm_settings_ui.js', 'app.js']));

app.api('/styles.css', () => new Response(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8'), {
  contentType: 'text/css; charset=utf-8',
}), 'GET');

app.api('/wv_showcase_ui.js', () => new Response(fs.readFileSync(path.join(__dirname, 'wv_showcase_ui.js'), 'utf-8'), {
  contentType: 'application/javascript; charset=utf-8',
}), 'GET');

app.api('/mdm_settings_ui.js', () => new Response(fs.readFileSync(path.join(__dirname, 'mdm_settings_ui.js'), 'utf-8'), {
  contentType: 'application/javascript; charset=utf-8',
}), 'GET');

app.api('/app.js', () => new Response(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf-8'), {
  contentType: 'application/javascript; charset=utf-8',
}), 'GET');

app.api('/api/clawy-mascot', () => {
  const p = path.join(__dirname, 'assets', 'clawy_mascot.png');
  try {
    const st = fs.lstatSync(p);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      return new Response(fs.readFileSync(p), {
        contentType: 'image/png',
        headers: { 'Cache-Control': 'public, max-age=86400' },
      });
    }
  } catch {}
  return new Response('Not found', { contentType: 'text/plain; charset=utf-8', status: 404 });
}, 'GET');

app.api('/api/state', async () => {
  const gcloud = detectGcloudConfigs();
  const cfg = readConfig(gcloud);
  const customPrompts = readCustomPrompts();
  return {
    ok: true,
    suite: {
      name: 'WV Admin Center',
      version: '1.7.3',
      releaseTag: PINNED_RELEASE_TAG,
      watermarkId: 'PF-WV-ADMIN',
      creator: 'Peter Fisher',
      repo: 'github.com/peterfishergcp/gps-ai-hub',
      dataRoot: DATA_ROOT,
      previewActionType: 'wv-preview-action'
    },
    corpCa: getCorpCaInfo(),
    clawyMascotDataUri: getMascotDataUri(),
    liveStatus: getLiveCapabilityStatus(getSharedLiveStateDir()),
    gcloud,
    config: cfg,
    prefs: readPrefs(),
    whatsNew: WHATS_NEW_BANNER,
    snapshot: readSnapshot(cfg.projectId, cfg.region),
    tasks: readTasks(),
    announcements: readAnnouncements(),
    playbooks: PLAYBOOKS.map((pb) => ({
      ...pb,
      defaultPrompt: pb.prompt,
      prompt: typeof customPrompts[pb.id] === 'string' && customPrompts[pb.id].trim() ? customPrompts[pb.id] : pb.prompt,
      customized: Boolean(typeof customPrompts[pb.id] === 'string' && customPrompts[pb.id].trim())
    })),
    roleTiers: ROLE_TIERS,
    auditTail: readAuditTail()
  };
}, 'GET');

app.api('/api/project/set', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const rawPid = String((payload && payload.projectId) || '').trim();
  if (!isValidProjectId(rawPid)) {
    return new Response(JSON.stringify({ ok: false, error: 'Project ID must be 6-30 lowercase letters, digits, or hyphens starting with a letter and ending with a letter or digit.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const rawRegion = String((payload && payload.region) || cur.region || 'us-east4').trim();
  const region = isValidRegion(rawRegion) ? rawRegion : 'us-east4';
  const recent = [rawPid, ...(cur.recentProjects || []).filter((x) => isValidProjectId(x) && x !== rawPid)].slice(0, 8);
  const next = {
    ...cur,
    projectId: rawPid,
    region,
    runtimeSa: `wvapp-runtime@${rawPid}.iam.gserviceaccount.com`,
    recentProjects: recent,
    autoDetected: false
  };
  const { layer3Json, handoffMd } = writeConfigAndLayer3(next);
  return { ok: true, config: next, snapshot: readSnapshot(rawPid, region), layer3Json, handoffMd };
}, 'POST');

app.api('/api/prefs/whats-new', async (payload) => {
  const cur = readPrefs();
  const id = String((payload && payload.dismissedWhatsNewId) || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
  const next = { ...cur, dismissedWhatsNewId: id };
  writePrefs(next);
  return { ok: true, prefs: next };
}, 'POST');

function writeSnapshotFile(projectId, snapshotObj, region) {
  ensureDirs();
  const baseDir = path.resolve(SNAPSHOTS_DIR);
  const outPath = path.resolve(baseDir, `${projectId}.json`);
  if (!outPath.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid snapshot path.');
  }
  if (fs.existsSync(outPath) && fs.lstatSync(outPath).isSymbolicLink()) {
    throw new Error('Refusing to overwrite symlinked snapshot file.');
  }
  const serialized = JSON.stringify(snapshotObj, null, 2);
  if (Buffer.byteLength(serialized, 'utf-8') > 2 * 1024 * 1024) {
    throw new Error('Snapshot exceeds 2 MB limit.');
  }
  fs.writeFileSync(outPath, serialized + '\n', 'utf-8');
  return readSnapshot(projectId, region);
}

app.api('/api/snapshots/import', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const pid = String((payload && payload.projectId) || cur.projectId || '').trim();
  if (!isValidProjectId(pid)) {
    return new Response(JSON.stringify({ ok: false, error: 'Set a valid active GCP Project ID before importing a snapshot.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const snap = payload && payload.snapshot;
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON snapshot object.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  try {
    const saved = writeSnapshotFile(pid, { ...snap, projectId: pid, sampleData: false, auditCompleted: true }, cur.region);
    return { ok: true, snapshot: saved };
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Snapshot import failed.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
}, 'POST');

app.api('/api/dashboards/live', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const pid = String((payload && payload.projectId) || cur.projectId || '').trim();
  if (!isValidProjectId(pid)) {
    return new Response(JSON.stringify({ ok: false, error: 'Select or set a valid GCP Project ID first using the Project pill in the top bar.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  try {
    const liveRes = await fetchLiveProjectDashboards(pid, payload && payload.windowDays);
    if (!liveRes || !liveRes.ok || !liveRes.snapshot) {
      return new Response(JSON.stringify({
        ok: false,
        error: (liveRes && liveRes.error) || 'Failed to query live GCP REST telemetry.',
        errorKind: (liveRes && liveRes.errorKind) || '',
        authDiagnostics: (liveRes && liveRes.authDiagnostics) || null,
      }), { contentType: 'application/json', status: (liveRes && liveRes.status) || 500 });
    }
    const saved = writeSnapshotFile(pid, liveRes.snapshot, cur.region);
    return {
      ok: true,
      projectId: pid,
      windowDays: liveRes.windowDays,
      checkedAt: liveRes.checkedAt,
      telemetrySources: liveRes.telemetrySources,
      liveMeta: liveRes.liveMeta,
      snapshot: saved,
    };
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      error: err && err.message ? err.message : 'Live GCP REST refresh failed.',
    }), { contentType: 'application/json', status: 500 });
  }
}, 'POST');

app.api('/api/tasks/toggle', async (payload) => {
  const id = String((payload && payload.id) || '').trim();
  const tasks = readTasks();
  const item = tasks.find((t) => t.id === id);
  if (item) item.done = !item.done;
  writeTasks(tasks);
  return { ok: true, tasks };
}, 'POST');

app.api('/api/tasks/add', async (payload) => {
  const title = String((payload && payload.title) || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
  const prio = ['P0', 'P1', 'P2'].includes(String(payload && payload.prio)) ? String(payload.prio) : 'P1';
  if (!title) {
    return new Response(JSON.stringify({ ok: false, error: 'Task title is required' }), { contentType: 'application/json', status: 400 });
  }
  const tasks = readTasks();
  tasks.unshift({
    id: 'task-' + Date.now().toString(36),
    prio,
    title,
    desc: 'Custom admin task added in WV Admin Center.',
    done: false
  });
  writeTasks(tasks);
  return { ok: true, tasks };
}, 'POST');

app.api('/api/announcements/sync', async () => {
  try {
    const remote = await httpsGetJsonStrict(REMOTE_ANNOUNCEMENTS_URL);
    const clean = sanitizeAnnouncementsPayload(remote);
    if (clean.announcements.length) {
      ensureDirs();
      fs.writeFileSync(ANNOUNCEMENTS_CACHE_FILE, JSON.stringify(clean, null, 2) + '\n', 'utf-8');
      return { ok: true, synced: true, announcements: clean };
    }
  } catch (err) {
    return { ok: false, synced: false, error: String(err && err.message ? err.message : err), announcements: readAnnouncements() };
  }
  return { ok: true, synced: false, announcements: readAnnouncements() };
}, 'POST');

app.api('/api/skill-doc', async (data) => {
  const id = String((data && data.id) || '').trim();
  if (!ALLOWED_SKILL_IDS.has(id)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unknown skill ID' }), { contentType: 'application/json', status: 404 });
  }
  const skillPath = path.resolve(PLUGIN_ROOT, 'skills', id, 'SKILL.md');
  if (!skillPath.startsWith(path.resolve(PLUGIN_ROOT, 'skills') + path.sep) || !fs.existsSync(skillPath) || fs.lstatSync(skillPath).isSymbolicLink()) {
    return new Response(JSON.stringify({ ok: false, error: 'SKILL.md not found' }), { contentType: 'application/json', status: 404 });
  }
  return { ok: true, id, path: skillPath, content: fs.readFileSync(skillPath, 'utf-8') };
}, 'GET');

app.api('/api/prompts/save', async (payload) => {
  ensureDirs();
  const id = String((payload && payload.id) || '').trim();
  if (!ALLOWED_SKILL_IDS.has(id)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unknown skill ID' }), { contentType: 'application/json', status: 400 });
  }
  const customPrompts = readCustomPrompts();
  if (payload && payload.reset) {
    delete customPrompts[id];
  } else {
    const txt = String((payload && payload.prompt) || '').trim().slice(0, 4000);
    if (!txt) {
      return new Response(JSON.stringify({ ok: false, error: 'Prompt cannot be empty' }), { contentType: 'application/json', status: 400 });
    }
    customPrompts[id] = txt;
  }
  fs.writeFileSync(CUSTOM_PROMPTS_FILE, JSON.stringify(customPrompts, null, 2) + '\n', 'utf-8');
  return { ok: true, id, customPrompts };
}, 'POST');

app.api('/api/layer3/save', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const pid = String((payload && payload.projectId) || cur.projectId || '').trim();
  if (!isValidProjectId(pid)) {
    return new Response(JSON.stringify({ ok: false, error: 'Project ID must be 6-30 lowercase letters, digits, or hyphens starting with a letter.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const reg = String((payload && payload.region) || cur.region || 'us-east4').trim();
  if (!isValidRegion(reg)) {
    return new Response(JSON.stringify({ ok: false, error: 'Region must be a valid GCP region (e.g. us-east4).' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const cleanLine = (v, fb) => String(v || fb).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const recent = [pid, ...(cur.recentProjects || []).filter((x) => isValidProjectId(x) && x !== pid)].slice(0, 8);
  const cfgObj = {
    ...cur,
    projectId: pid,
    region: reg,
    domain: cleanLine(payload && payload.domain, cur.domain || '<YOUR_DOMAIN>'),
    groupEmail: cleanLine(payload && payload.groupEmail, cur.groupEmail || 'wv-cloudrun-deployers@<YOUR_DOMAIN>'),
    runtimeSa: cleanLine(payload && payload.runtimeSa, `wvapp-runtime@${pid}.iam.gserviceaccount.com`),
    accessMode: ['iap', 'internal-only'].includes(String(payload && payload.accessMode)) ? String(payload.accessMode) : 'iap',
    profile: ['strict-least-privilege', 'sandbox-nonprod'].includes(String(payload && payload.profile)) ? String(payload.profile) : 'strict-least-privilege',
    recentProjects: recent,
    autoDetected: false
  };
  const { layer3Json, handoffMd } = writeConfigAndLayer3(cfgObj);
  return { ok: true, config: cfgObj, layer3Json, handoffMd, savedTo: HANDOFF_FILE };
}, 'POST');

app.api('/api/clawy/live/status', async () => getLiveCapabilityStatus(getSharedLiveStateDir()), 'GET');

app.api('/api/clawy/live/prefs', async (data) => {
  try {
    const dir = getSharedLiveStateDir();
    const saved = writeLivePrefs(dir, data || {});
    return { ok: true, prefs: saved, status: getLiveCapabilityStatus(dir) };
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Invalid Live preferences.' }),
      { contentType: 'application/json', status: 400 }
    );
  }
}, 'POST');

app.api('/api/clawy/live/start', async (data) => {
  const pool = collectAdminLivePool();
  const skillsSummary = pool.map((s) => `- ${s.command}: ${s.title}`).join('\n');
  const gcloud = detectGcloudConfigs();
  const cfg = readConfig(gcloud);
  const overrides = data && typeof data === 'object' ? { ...data } : {};
  if (!overrides.projectId && isValidProjectId(cfg.projectId)) {
    overrides.projectId = cfg.projectId;
  }
  return startLiveSession({
    stateDir: getSharedLiveStateDir(),
    skillsSummary,
    matchSkillsFn: (q) => matchAdminPlaybooks(q),
    overrides,
  });
}, 'POST');

app.api('/api/clawy/live/audio', async (data) => {
  const res = pushLiveMicAudio(data && data.sessionId, data && data.audioBase64, data && data.sampleRate);
  if (!res.ok) {
    return new Response(JSON.stringify({ ok: false, error: res.error }), {
      contentType: 'application/json',
      status: res.status || 400,
    });
  }
  return { ok: true };
}, 'POST');

app.api('/api/clawy/live/text', async (data) => {
  const res = sendLiveTextTurn(data && data.sessionId, data && data.text);
  if (!res.ok) {
    return new Response(JSON.stringify({ ok: false, error: res.error }), {
      contentType: 'application/json',
      status: res.status || 400,
    });
  }
  return { ok: true };
}, 'POST');

app.api('/api/clawy/live/poll', async (data) => pollLiveSession(data && data.sessionId), 'GET');

app.api('/api/clawy/live/stop', async (data) => closeLiveSession(data && data.sessionId, 'user_stopped'), 'POST');

process.on('SIGTERM', () => closeLiveSession(null, 'shutdown'));
process.on('SIGINT', () => closeLiveSession(null, 'shutdown'));

await app.run();
