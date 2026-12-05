#!/usr/bin/env node
/**
 * AGY Admin Center Sidecar Backend (`main.mjs`) — v1.1.0
 * Runs on Antigravity Desktop's built-in Node runtime via `sidecar_sdk` (zero npm packages, zero TCP ports, zero shell subprocesses).
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-AGY-ADMIN
 */
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { buildInlinedSidecarHtml } from './sidecar_html_inliner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const DATA_ROOT = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-admin');
const AUDIT_FILE = path.join(DATA_ROOT, 'audit', 'admin_audit_log.md');
const CONFIG_FILE = path.join(DATA_ROOT, 'admin_config.json');
const TASKS_FILE = path.join(DATA_ROOT, 'admin_tasks.json');
const CUSTOM_PROMPTS_FILE = path.join(DATA_ROOT, 'custom_prompts.json');
const ANNOUNCEMENTS_CACHE_FILE = path.join(DATA_ROOT, 'announcements_cache.json');
const HANDOFF_FILE = path.join(DATA_ROOT, 'handoff', 'antigravity_templates_config.md');
const REMOTE_ANNOUNCEMENTS_URL = 'https://raw.githubusercontent.com/peterfishergcp/gps-ai-hub/main/projects/generic-agy-admin-suite/admin-announcements.json';

const DEFAULT_CONFIG = {
  projectId: '',
  region: 'us-east4',
  domain: '<YOUR_DOMAIN>',
  groupEmail: 'agy-cloudrun-deployers@<YOUR_DOMAIN>',
  runtimeSa: 'agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com',
  accessMode: 'iap',
  profile: 'sandbox-app-project',
  recentProjects: []
};

const DEFAULT_TASKS = [
  {
    id: 'task-bootstrap',
    prio: 'P0',
    title: 'Run dry-run Cloud Run + IAP & Data Platform project bootstrap',
    desc: 'Verify APIs, shared agyapp-runtime SA, and 15 least-privilege Security Group roles (zero owner/editor).',
    actionLabel: 'Run Bootstrap ->',
    prompt: '/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the dry-run provisioning plan (do NOT execute mutations until I confirm).',
    done: false
  },
  {
    id: 'task-iam-audit',
    prio: 'P0',
    title: 'Run 5-point IAM, Service Account key & Cloud Run IAP drift audit',
    desc: 'Confirm zero roles/owner or roles/editor drift, zero user-managed SA keys, and zero public Cloud Run services.',
    actionLabel: 'Run Audit ->',
    prompt: '/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on project <YOUR_PROJECT_ID>.',
    done: false
  },
  {
    id: 'task-model-check',
    prio: 'P1',
    title: 'Check active agents via Cloud Trace _AllSpans before model retirements',
    desc: 'Inventory any pinned agents before disabling deprecated Gemini models in Feature Management.',
    actionLabel: 'Check Models ->',
    prompt: '/admin-model-lifecycle Generate and run the read-only Cloud Trace _AllSpans SQL check for project <YOUR_PROJECT_ID> to inventory active agents by Gemini model.',
    done: false
  },
  {
    id: 'task-handoff',
    prio: 'P1',
    title: 'Publish Antigravity Templates config doc to deployer Google Drive folder',
    desc: 'Enable end users to run /deploy-cloudrun with your pre-bound agyapp-runtime SA and IAP defaults.',
    actionLabel: 'Open Handoff',
    tabTarget: 'handoff',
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
    summary: 'Enable Cloud Run, IAP & Data Platform APIs, create agyapp-runtime SA, bind 15 least-privilege Security Group roles (0 owner/editor), and generate Antigravity Templates config.',
    prompt: '/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the full dry-run provisioning plan for agyapp-runtime and agy-cloudrun-deployers (do NOT execute mutations until I confirm).'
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
    id: 'agy-admin-update',
    title: 'Incremental Admin Suite Sync',
    category: 'Configurations & Governance',
    risk: 'Local Config Sync',
    roles: 'Local Admin',
    summary: 'Refresh AGY Admin Center playbooks and UI in <1 second via SHA-256 diff over HTTPS 443 (zero git) while preserving admin_audit_log.md, tasks, and custom prompts.',
    prompt: '/agy-admin-update Check for updates to AGY Admin Center with --dry-run first and summarize any changed playbooks or UI files.'
  },
  {
    id: 'admin-sharepoint-preflight',
    title: 'SharePoint Day-0 Pre-Flight',
    category: 'Data Connectors & MCP',
    risk: 'Read-Only',
    roles: 'SharePoint Admin (Read-Only)',
    summary: 'Generate the 5-section read-only Windows PowerShell diagnostic (_api/web nested SPWeb subsite check, Sites.Selected Format-List, Federated Credentials, recursivelyCrawlNestedSites, eeeu_enabled).',
    prompt: '/admin-sharepoint-preflight Generate the 5-section read-only Windows PowerShell Day-0 SharePoint Data Ingestion pre-flight script and decision checklist for our target library.'
  },
  {
    id: 'admin-adoption-dashboard',
    title: 'Project Adoption & IAM Dashboard',
    category: 'Analytics & Dashboards',
    risk: 'Read-Only',
    roles: 'Viewer / BigQuery Job User (optional)',
    summary: 'Build a 100% serverless HTML dashboard tracking Provisioned -> Active -> MAU activation, IAM hygiene, Cloud Run IAP coverage, and _AllSpans model usage with Chrome/Edge export.',
    prompt: '/admin-adoption-dashboard Generate our project-wide serverless HTML Admin Adoption Funnel, IAM Hygiene, and Cloud Run IAP dashboard for project <YOUR_PROJECT_ID>.'
  }
];

const ALLOWED_SKILL_IDS = new Set(PLAYBOOKS.map((p) => p.id));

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
      if (project) {
        found.push({ name, project, account, region: region || 'us-east4', active: name === activeName });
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
  if ((!merged.projectId || merged.projectId.startsWith('<')) && gcloudInfo && gcloudInfo.activeConfig && gcloudInfo.activeConfig.project) {
    merged.projectId = gcloudInfo.activeConfig.project;
    if (!saved.region && gcloudInfo.activeConfig.region) merged.region = gcloudInfo.activeConfig.region;
    if (!saved.runtimeSa || String(saved.runtimeSa).includes('<YOUR_PROJECT_ID>')) {
      merged.runtimeSa = `agyapp-runtime@${merged.projectId}.iam.gserviceaccount.com`;
    }
    merged.autoDetected = true;
  }
  if (!Array.isArray(merged.recentProjects)) merged.recentProjects = [];
  return merged;
}

function writeConfigAndHandoff(cfgObj) {
  ensureDirs();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfgObj, null, 2) + '\n', 'utf-8');
  const p = cfgObj.projectId || '<YOUR_PROJECT_ID>';
  const handoffMd = [
    '# Antigravity Templates - Cloud Run Deployment Config',
    '',
    `* Project ID: ${p}`,
    `* Region: ${cfgObj.region || 'us-east4'}`,
    `* Access Mode: ${cfgObj.accessMode || 'iap'}`,
    `* Authorized Principals / Entra Groups (if internal/IAP): @${(cfgObj.domain || '<YOUR_DOMAIN>').replace(/^@/, '')}`,
    `* Runtime Service Account: ${cfgObj.runtimeSa || 'agyapp-runtime@' + p + '.iam.gserviceaccount.com'}`,
    '* Create Service Account if Missing?: no',
    '',
    '<!-- Provenance: Created by Peter Fisher | PF-AGY-ADMIN v1.1.0 -->'
  ].join('\n') + '\n';
  fs.writeFileSync(HANDOFF_FILE, handoffMd, 'utf-8');
  return handoffMd;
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

function readAnnouncements() {
  for (const p of [ANNOUNCEMENTS_CACHE_FILE, path.join(__dirname, 'announcements.json')]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, ''));
        if (parsed && Array.isArray(parsed.announcements)) return parsed;
      }
    } catch {}
  }
  return { version: '1.1.0', updatedAt: '', announcements: [] };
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

function httpsGetJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(httpsGetJson(res.headers.location));
      }
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8').replace(/^\uFEFF/, ''))); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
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

app.api('/api/state', async () => {
  const gcloud = detectGcloudConfigs();
  const customPrompts = readCustomPrompts();
  return {
    ok: true,
    suite: {
      name: 'AGY Admin Center',
      version: '1.1.0',
      watermarkId: 'PF-AGY-ADMIN',
      creator: 'Peter Fisher',
      repo: 'github.com/peterfishergcp/gps-ai-hub',
      dataRoot: DATA_ROOT
    },
    gcloud,
    config: readConfig(gcloud),
    tasks: readTasks(),
    announcements: readAnnouncements(),
    playbooks: PLAYBOOKS.map((pb) => ({
      ...pb,
      defaultPrompt: pb.prompt,
      prompt: typeof customPrompts[pb.id] === 'string' && customPrompts[pb.id].trim() ? customPrompts[pb.id] : pb.prompt,
      customized: Boolean(typeof customPrompts[pb.id] === 'string' && customPrompts[pb.id].trim())
    })),
    roles: CORE_ROLES,
    auditTail: readAuditTail()
  };
}, 'GET');

app.api('/api/project/set', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const rawPid = String((payload && payload.projectId) || '').trim().slice(0, 120);
  if (!rawPid || !/^[a-z][a-z0-9-](4, 62)$/.test(rawPid)) {
    return new Response(JSON.stringify({ ok: false, error: 'Project ID must be 6-63 lowercase letters, digits, or hyphens starting with a letter.' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const region = String((payload && payload.region) || cur.region || 'us-east4').trim().slice(0, 40);
  const recent = [rawPid, ...(cur.recentProjects || []).filter((x) => x && x !== rawPid)].slice(0, 8);
  const next = {
    ...cur,
    projectId: rawPid,
    region,
    runtimeSa: `agyapp-runtime@${rawPid}.iam.gserviceaccount.com`,
    recentProjects: recent,
    autoDetected: false
  };
  const handoffMd = writeConfigAndHandoff(next);
  return { ok: true, config: next, handoffMd };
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
    desc: 'Custom admin task added in AGY Admin Center.',
    done: false
  });
  writeTasks(tasks);
  return { ok: true, tasks };
}, 'POST');

app.api('/api/announcements/sync', async () => {
  try {
    const remote = await httpsGetJson(REMOTE_ANNOUNCEMENTS_URL);
    if (remote && Array.isArray(remote.announcements)) {
      ensureDirs();
      fs.writeFileSync(ANNOUNCEMENTS_CACHE_FILE, JSON.stringify(remote, null, 2) + '\n', 'utf-8');
      return { ok: true, synced: true, announcements: remote };
    }
  } catch (err) {
    return { ok: false, synced: false, error: String(err && err.message ? err.message : err), announcements: readAnnouncements() };
  }
  return { ok: true, synced: false, announcements: readAnnouncements() };
}, 'POST');

app.api('/api/skill-doc', async (data) => {
  const id = String((data && data.id) || '').trim();
  if (!ALLOWED_SKILL_IDS.has(id)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unknown skill ID' }), {
      contentType: 'application/json',
      status: 404,
    });
  }
  const skillPath = path.join(PLUGIN_ROOT, 'skills', id, 'SKILL.md');
  if (!fs.existsSync(skillPath) || fs.lstatSync(skillPath).isSymbolicLink()) {
    return new Response(JSON.stringify({ ok: false, error: 'SKILL.md not found' }), {
      contentType: 'application/json',
      status: 404,
    });
  }
  return { ok: true, id, path: skillPath, content: fs.readFileSync(skillPath, 'utf-8') };
}, 'GET');

app.api('/api/prompts/save', async (payload) => {
  ensureDirs();
  const id = String((payload && payload.id) || '').trim();
  if (!ALLOWED_SKILL_IDS.has(id)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unknown skill ID' }), {
      contentType: 'application/json',
      status: 400,
    });
  }
  const customPrompts = readCustomPrompts();
  if (payload && payload.reset) {
    delete customPrompts[id];
  } else {
    const txt = String((payload && payload.prompt) || '').trim().slice(0, 4000);
    if (!txt) {
      return new Response(JSON.stringify({ ok: false, error: 'Prompt cannot be empty' }), {
        contentType: 'application/json',
        status: 400,
      });
    }
    customPrompts[id] = txt;
  }
  fs.writeFileSync(CUSTOM_PROMPTS_FILE, JSON.stringify(customPrompts, null, 2) + '\n', 'utf-8');
  return { ok: true, id, customPrompts };
}, 'POST');

app.api('/api/handoff/save', async (payload) => {
  const gcloud = detectGcloudConfigs();
  const cur = readConfig(gcloud);
  const safe = (v, fb) => String(v || fb).replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  const pid = safe(payload?.projectId, cur.projectId || '<YOUR_PROJECT_ID>');
  const recent = !pid.startsWith('<') ? [pid, ...(cur.recentProjects || []).filter((x) => x && x !== pid)].slice(0, 8) : (cur.recentProjects || []);
  const cfgObj = {
    ...cur,
    projectId: pid,
    region: safe(payload?.region, cur.region || 'us-east4'),
    domain: safe(payload?.domain, cur.domain || '<YOUR_DOMAIN>'),
    groupEmail: safe(payload?.groupEmail, cur.groupEmail || 'agy-cloudrun-deployers@<YOUR_DOMAIN>'),
    runtimeSa: safe(payload?.runtimeSa, cur.runtimeSa || `agyapp-runtime@${pid}.iam.gserviceaccount.com`),
    accessMode: safe(payload?.accessMode, 'iap'),
    profile: safe(payload?.profile, 'sandbox-app-project'),
    recentProjects: recent,
    autoDetected: false
  };
  const handoffMd = writeConfigAndHandoff(cfgObj);
  return { ok: true, config: cfgObj, handoffMd, savedTo: HANDOFF_FILE };
}, 'POST');

await app.run();
