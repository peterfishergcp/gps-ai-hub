#!/usr/bin/env node
/**
 * AGY Admin Center Sidecar Backend (`main.mjs`)
 * Runs on Antigravity Desktop's built-in Node runtime via `sidecar_sdk` (zero npm packages, zero TCP ports).
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-AGY-ADMIN
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { buildInlinedSidecarHtml } from './sidecar_html_inliner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_ROOT = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-admin');
const AUDIT_FILE = path.join(DATA_ROOT, 'audit', 'admin_audit_log.md');
const CONFIG_FILE = path.join(DATA_ROOT, 'admin_config.json');
const HANDOFF_FILE = path.join(DATA_ROOT, 'handoff', 'antigravity_templates_config.md');

const DEFAULT_CONFIG = {
  projectId: '<YOUR_PROJECT_ID>',
  region: 'us-east4',
  domain: '<YOUR_DOMAIN>',
  groupEmail: 'agy-cloudrun-deployers@<YOUR_DOMAIN>',
  runtimeSa: 'agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com',
  accessMode: 'iap',
  profile: 'sandbox-app-project'
};

const PLAYBOOKS = [
  {
    id: 'admin-project-bootstrap',
    category: 'Setup & Provisioning',
    risk: 'Dry-Run + Confirm',
    roles: 'Project IAM Admin / Groups Admin',
    summary: 'Enables Cloud Run, IAP & Data Platform APIs, creates agyapp-runtime SA, creates Security Group, binds 15 least-privilege roles (zero owner/editor), and generates Antigravity Templates config.',
    prompt: '/admin-project-bootstrap Run read-only pre-flight and print the dry-run provisioning plan for my GCP project (do NOT execute mutations until I confirm).'
  },
  {
    id: 'admin-iam-drift-audit',
    category: 'Security & Permissions',
    risk: 'Read-Only',
    roles: 'Viewer / Security Reviewer',
    summary: 'Scans project IAM, Service Account JSON keys, and Cloud Run services for roles/owner, roles/editor, default Compute SA, --allow-unauthenticated exposure, and inline secret env vars.',
    prompt: '/admin-iam-drift-audit Run a read-only 5-point IAM and Cloud Run security posture audit on my active GCP project and print a severity scorecard.'
  },
  {
    id: 'admin-wif-entra-setup',
    category: 'Security & Permissions',
    risk: 'Dry-Run + Confirm',
    roles: 'Org Workforce Pool Admin + Entra App Admin',
    summary: 'Configures a dedicated 1-provider Entra ID Workforce Identity Pool (CODE flow via Secret Manager, lowercase email/UPN mapping, attribute.as_user_identifier_1, >200-group protection, Error 701 guard).',
    prompt: '/admin-wif-entra-setup Run a read-only check on our Workforce Identity Pools and walk me through setting up a dedicated 1-provider Entra ID pool for IAP.'
  },
  {
    id: 'admin-model-lifecycle',
    category: 'Configurations & Governance',
    risk: 'Read-Only',
    roles: 'Logging / Trace Viewer + GE Admin',
    summary: 'Runs Cloud Trace Log Analytics (_AllSpans) SQL to inventory active agents pinned to a Gemini model before disabling it in Feature Management, plus rollback & Auto migration guidance.',
    prompt: '/admin-model-lifecycle Check which active agents are calling a Gemini model via _AllSpans before we disable it in Feature Management.'
  },
  {
    id: 'admin-sharepoint-preflight',
    category: 'Data Connectors & MCP',
    risk: 'Read-Only',
    roles: 'SharePoint Admin (Read-Only)',
    summary: 'Generates the 5-section read-only PowerShell pre-flight (_api/web nested SPWeb check, Sites.Selected Format-List audit, Federated Credentials, recursivelyCrawlNestedSites & eeeu_enabled review).',
    prompt: '/admin-sharepoint-preflight Generate the read-only Day-0 SharePoint Data Ingestion pre-flight checklist and PowerShell script for our target library.'
  },
  {
    id: 'admin-adoption-dashboard',
    category: 'Analytics & Dashboards',
    risk: 'Read-Only',
    roles: 'Viewer / BigQuery Job User (optional)',
    summary: 'Builds a serverless HTML project-wide Adoption Funnel, IAM Hygiene & Model Usage dashboard with 1-click standalone Chrome/Edge export.',
    prompt: '/admin-adoption-dashboard Generate our project-wide Admin Adoption, IAM Hygiene, and Model Usage dashboard.'
  },
  {
    id: 'agy-admin-update',
    category: 'Configurations & Governance',
    risk: 'Local Config Sync',
    roles: 'Local User',
    summary: 'Incrementally refreshes AGY Admin Center skills & UI via SHA-256 diff over HTTPS 443 (<1s, zero git) while keeping local audit logs and configs intact.',
    prompt: '/agy-admin-update Check for updates to AGY Admin Center via dry-run first.'
  }
];

const CORE_ROLES = [
  { role: 'roles/run.admin', group: 'Core Cloud Run + IAP', scope: 'Deploy, update, configure --iap, set IAP invoker, tear down services' },
  { role: 'roles/cloudbuild.builds.editor', group: 'Core Cloud Run + IAP', scope: 'Submit & cancel remote gcloud run deploy --source . builds' },
  { role: 'roles/artifactregistry.admin', group: 'Core Cloud Run + IAP', scope: 'Manage cloud-run-source-deploy repo & images' },
  { role: 'roles/storage.admin', group: 'Core Cloud Run + IAP', scope: 'Manage source staging bucket (scope tightly in strict prod)' },
  { role: 'roles/iam.serviceAccountAdmin', group: 'Core Cloud Run + IAP', scope: 'Manage per-app runtime SAs (scope tightly in strict prod)' },
  { role: 'roles/iam.serviceAccountUser', group: 'Core Cloud Run + IAP', scope: 'Attach runtime SA (iam.serviceAccounts.actAs) during deploy' },
  { role: 'roles/iap.admin', group: 'Core Cloud Run + IAP', scope: 'Enable IAP and bind roles/iap.httpsResourceAccessor' },
  { role: 'roles/serviceusage.serviceUsageConsumer', group: 'Core Cloud Run + IAP', scope: 'Consume IT-enabled APIs & quota' },
  { role: 'roles/logging.viewer', group: 'Core Cloud Run + IAP', scope: 'Inspect Cloud Build & Cloud Run logs' },
  { role: 'roles/datastore.owner', group: 'Data Platform (Optional)', scope: 'Create/manage Firestore databases, indexes & TTL' },
  { role: 'roles/firebase.admin', group: 'Data Platform (Optional)', scope: 'Manage Firebase project config, Auth & Security Rules' },
  { role: 'roles/cloudsql.admin', group: 'Data Platform (Optional)', scope: 'Create/manage Cloud SQL PostgreSQL instances & DBs' },
  { role: 'roles/secretmanager.admin', group: 'Data Platform (Optional)', scope: 'Create/rotate DB & app secrets (--set-secrets)' },
  { role: 'roles/bigquery.dataOwner', group: 'Data Platform (Optional)', scope: 'Create/manage BigQuery datasets & dataset IAM' },
  { role: 'roles/bigquery.jobUser', group: 'Data Platform (Optional)', scope: 'Run parameterized read-only BigQuery analytics queries' }
];

function ensureDirs() {
  fs.mkdirSync(path.join(DATA_ROOT, 'audit'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(DATA_ROOT, 'handoff'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(DATA_ROOT, 'dashboards'), { recursive: true, mode: 0o700 });
}

function readConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8').replace(/^\uFEFF/, '')) };
    }
  } catch {}
  return { ...DEFAULT_CONFIG };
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

const app = new SidecarApp();

app.page('/', () => buildInlinedSidecarHtml(__dirname, ['app.js']));

app.api(
  '/styles.css',
  () =>
    new Response(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8'), {
      contentType: 'text/css; charset=utf-8',
    }),
  'GET'
);

app.api(
  '/app.js',
  () =>
    new Response(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf-8'), {
      contentType: 'application/javascript; charset=utf-8',
    }),
  'GET'
);

app.api('/api/state', async () => ({
  ok: true,
  suite: {
    name: 'AGY Admin Center',
    version: '1.0.0',
    watermarkId: 'PF-AGY-ADMIN',
    creator: 'Peter Fisher',
    repo: 'github.com/peterfishergcp/gps-ai-hub',
    dataRoot: DATA_ROOT
  },
  config: readConfig(),
  playbooks: PLAYBOOKS,
  roles: CORE_ROLES,
  auditTail: readAuditTail()
}), 'GET');

app.api('/api/handoff/save', async (payload) => {
  ensureDirs();
  const safe = (v, fb) => String(v || fb).replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  const cfgObj = {
    projectId: safe(payload?.projectId, DEFAULT_CONFIG.projectId),
    region: safe(payload?.region, DEFAULT_CONFIG.region),
    domain: safe(payload?.domain, DEFAULT_CONFIG.domain),
    groupEmail: safe(payload?.groupEmail, DEFAULT_CONFIG.groupEmail),
    runtimeSa: safe(payload?.runtimeSa, DEFAULT_CONFIG.runtimeSa),
    accessMode: safe(payload?.accessMode, 'iap'),
    profile: safe(payload?.profile, 'sandbox-app-project')
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfgObj, null, 2) + '\n', 'utf-8');
  const handoffMd = [
    '# Antigravity Templates - Cloud Run Deployment Config',
    '',
    `* Project ID: ${cfgObj.projectId}`,
    `* Region: ${cfgObj.region}`,
    `* Access Mode: ${cfgObj.accessMode}`,
    `* Authorized Principals / Entra Groups (if internal/IAP): @${cfgObj.domain}`,
    `* Runtime Service Account: ${cfgObj.runtimeSa}`,
    '* Create Service Account if Missing?: no',
    '',
    '<!-- Provenance: Created by Peter Fisher | PF-AGY-ADMIN v1.0.0 -->'
  ].join('\n') + '\n';
  fs.writeFileSync(HANDOFF_FILE, handoffMd, 'utf-8');
  return { ok: true, config: cfgObj, handoffMd, savedTo: HANDOFF_FILE };
}, 'POST');

await app.run();
