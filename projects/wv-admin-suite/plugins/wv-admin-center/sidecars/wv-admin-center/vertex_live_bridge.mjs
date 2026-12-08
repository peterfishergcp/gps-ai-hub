/**
 * Real-Time Vertex AI Gemini Live API WebSocket Bridge (`vertex_live_bridge.mjs`)
 *
 * Pure Node.js stdlib + built-in WebSocket (Node 22+/24+) — zero npm packages,
 * zero TCP port listeners (communicates strictly over SidecarApp IPC routes),
 * zero API keys, and zero temp-directory writes.
 *
 * Authentication is discovered silently from existing Google Cloud credentials
 * on the machine (env token -> local ADC refresh_token over HTTPS -> optional
 * non-interactive gcloud fallback). Bearer tokens never leave this Node process.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_LIVE_LOCATION = 'us-central1';
export const DEFAULT_LIVE_VOICE = 'Kore';

export const ALLOWED_LIVE_MODELS = Object.freeze([
  'gemini-3.8-live',
  'gemini-live-2.5-flash-native-audio',
]);

export const ALLOWED_LIVE_LOCATIONS = Object.freeze([
  'us-central1',
  'us-east1',
  'us-east4',
  'us-west1',
  'us-south1',
  'europe-west1',
  'europe-west4',
  'asia-northeast1',
  'asia-southeast1',
]);

export const ALLOWED_LIVE_VOICES = Object.freeze([
  'Kore',
  'Aoede',
  'Puck',
  'Charon',
  'Fenrir',
  'Leda',
  'Orus',
  'Zephyr',
]);

const GCP_PROJECT_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/;
const SESSION_ID_RE = /^[a-f0-9]{24,64}$/;
const GCLOUD_CONFIG_NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const MAX_STREAM_CHUNK_BYTES = 192 * 1024;
const MAX_TEXT_CHARS = 4000;
const MAX_AUDIO_QUEUE = 120;
const MAX_EVENT_QUEUE = 80;
const SESSION_IDLE_MS = 45 * 1000;
const SETUP_TIMEOUT_MS = 10 * 1000;

let cachedToken = null; // { token: string, expiresAt: number, source: string }
let activeSession = null;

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

export function isValidGcpProject(val) {
  return typeof val === 'string' && GCP_PROJECT_RE.test(val.trim());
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

function findAdcFilePath() {
  const candidates = [];
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()) {
    candidates.push(path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()));
  }
  for (const dir of getGcloudConfigDirs()) {
    candidates.push(path.join(dir, 'application_default_credentials.json'));
  }
  for (const cand of candidates) {
    const st = lstatSafe(cand);
    if (st && st.isFile() && !st.isSymbolicLink() && st.size > 0 && st.size <= 256 * 1024) {
      return cand;
    }
  }
  return '';
}

function readAdcJsonSafe() {
  const adcPath = findAdcFilePath();
  if (!adcPath) return { path: '', data: null };
  try {
    const raw = stripBom(fs.readFileSync(adcPath, 'utf-8'));
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { path: adcPath, data: parsed } : { path: adcPath, data: null };
  } catch {
    return { path: adcPath, data: null };
  }
}

function readGcloudIniProject() {
  for (const dir of getGcloudConfigDirs()) {
    try {
      const activePath = path.join(dir, 'active_config');
      const activeSt = lstatSafe(activePath);
      let cfgName = 'default';
      if (activeSt && activeSt.isFile() && !activeSt.isSymbolicLink() && activeSt.size < 256) {
        const readName = stripBom(fs.readFileSync(activePath, 'utf-8')).trim();
        if (GCLOUD_CONFIG_NAME_RE.test(readName)) cfgName = readName;
      }
      const cfgPath = path.join(dir, 'configurations', `config_${cfgName}`);
      const cfgSt = lstatSafe(cfgPath);
      if (!cfgSt || !cfgSt.isFile() || cfgSt.isSymbolicLink() || cfgSt.size > 64 * 1024) continue;
      const lines = stripBom(fs.readFileSync(cfgPath, 'utf-8')).split(/\r?\n/);
      let inCore = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
          inCore = trimmed.slice(1, -1).trim().toLowerCase() === 'core';
          continue;
        }
        if (inCore) {
          const m = /^project\s*=\s*(.+)$/i.exec(trimmed);
          if (m && isValidGcpProject(m[1].trim())) {
            return { projectId: m[1].trim(), source: `gcloud-config:${cfgName}` };
          }
        }
      }
    } catch {}
  }
  return null;
}

function readGeInstanceProject() {
  const base = path.join(os.homedir(), '.gemini', 'config', 'plugin_data');
  for (const folder of ['my-antigravity', 'wv-antigravity']) {
    const p = path.join(base, folder, 'ge-instance.json');
    const st = lstatSafe(p);
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024) continue;
    try {
      const d = JSON.parse(stripBom(fs.readFileSync(p, 'utf-8')));
      const cand = d && (d.projectId || d.project || d.gcpProjectId);
      if (isValidGcpProject(cand)) {
        return { projectId: cand.trim(), source: 'ge-instance.json' };
      }
    } catch {}
  }
  return null;
}

export function readLivePrefs(stateDir) {
  const defaults = {
    projectId: '',
    location: DEFAULT_LIVE_LOCATION,
    voiceName: DEFAULT_LIVE_VOICE,
    model: DEFAULT_LIVE_MODEL,
  };
  if (!stateDir) return defaults;
  const p = path.join(stateDir, 'live_prefs.json');
  const st = lstatSafe(p);
  if (!st || !st.isFile() || st.isSymbolicLink() || st.size > 16 * 1024) return defaults;
  try {
    const raw = JSON.parse(stripBom(fs.readFileSync(p, 'utf-8')));
    return {
      projectId: isValidGcpProject(raw && raw.projectId) ? raw.projectId.trim() : '',
      location: ALLOWED_LIVE_LOCATIONS.includes(raw && raw.location) ? raw.location : DEFAULT_LIVE_LOCATION,
      voiceName: ALLOWED_LIVE_VOICES.includes(raw && raw.voiceName) ? raw.voiceName : DEFAULT_LIVE_VOICE,
      model: ALLOWED_LIVE_MODELS.includes(raw && raw.model) ? raw.model : DEFAULT_LIVE_MODEL,
    };
  } catch {
    return defaults;
  }
}

export function writeLivePrefs(stateDir, patch) {
  const cur = readLivePrefs(stateDir);
  const next = { ...cur };
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'projectId')) {
    const v = typeof patch.projectId === 'string' ? patch.projectId.trim() : '';
    if (v === '') {
      next.projectId = '';
    } else if (isValidGcpProject(v)) {
      next.projectId = v;
    } else {
      throw new Error('Invalid GCP project ID format (lowercase letters, digits, hyphens; 6-63 chars).');
    }
  }
  if (patch && typeof patch.location === 'string') {
    if (!ALLOWED_LIVE_LOCATIONS.includes(patch.location)) {
      throw new Error('Unsupported Vertex AI location.');
    }
    next.location = patch.location;
  }
  if (patch && typeof patch.voiceName === 'string') {
    if (!ALLOWED_LIVE_VOICES.includes(patch.voiceName)) {
      throw new Error('Unsupported Gemini Live voice name.');
    }
    next.voiceName = patch.voiceName;
  }
  if (patch && typeof patch.model === 'string') {
    if (!ALLOWED_LIVE_MODELS.includes(patch.model)) {
      throw new Error('Unsupported Gemini Live model.');
    }
    next.model = patch.model;
  }
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const target = path.join(stateDir, 'live_prefs.json');
  const existing = lstatSafe(target);
  if (existing && (existing.isSymbolicLink() || existing.isDirectory())) {
    throw new Error('Cannot write live_prefs.json: invalid target.');
  }
  const staging = `${target}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(staging, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(staging, target);
  return next;
}

function runGcloudSafe(args, timeoutMs = 2800) {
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

function refreshAuthorizedUserToken(adc) {
  return new Promise((resolve, reject) => {
    const form = new URLSearchParams({
      client_id: String(adc.client_id || ''),
      client_secret: String(adc.client_secret || ''),
      refresh_token: String(adc.refresh_token || ''),
      grant_type: 'refresh_token',
    }).toString();

    const req = https.request(
      {
        hostname: 'oauth2.googleapis.com',
        path: '/token',
        method: 'POST',
        timeout: 6000,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(form),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf-8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`OAuth token refresh failed (HTTP ${res.statusCode || 0})`));
            return;
          }
          try {
            const json = JSON.parse(body);
            if (!json || typeof json.access_token !== 'string' || !json.access_token) {
              reject(new Error('OAuth token response missing access_token'));
              return;
            }
            const expiresInSec = Math.max(60, Number(json.expires_in) || 3500);
            resolve({
              token: json.access_token,
              expiresAt: Date.now() + expiresInSec * 1000,
              source: 'adc-refresh',
            });
          } catch {
            reject(new Error('Invalid OAuth token JSON response'));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('OAuth token refresh timed out'));
    });
    req.on('error', (err) => reject(err));
    req.write(form);
    req.end();
  });
}

export function discoverGcpProject(stateDir) {
  const prefs = readLivePrefs(stateDir);
  if (prefs.projectId) {
    return { projectId: prefs.projectId, source: 'live_prefs' };
  }
  for (const envKey of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'DEVSHELL_PROJECT_ID', 'CLOUDSDK_CORE_PROJECT']) {
    const v = process.env[envKey];
    if (isValidGcpProject(v)) {
      return { projectId: v.trim(), source: `env:${envKey}` };
    }
  }
  const adc = readAdcJsonSafe();
  if (adc.data && isValidGcpProject(adc.data.quota_project_id)) {
    return { projectId: adc.data.quota_project_id.trim(), source: 'adc-quota-project' };
  }
  const ini = readGcloudIniProject();
  if (ini) return ini;
  const ge = readGeInstanceProject();
  if (ge) return ge;
  return { projectId: '', source: '' };
}

export async function resolveGcpProjectAsync(stateDir) {
  const sync = discoverGcpProject(stateDir);
  if (sync.projectId) return sync;
  const cliProj = await runGcloudSafe(['config', 'get-value', 'core/project', '--quiet']);
  if (isValidGcpProject(cliProj)) {
    return { projectId: cliProj.trim(), source: 'gcloud-cli' };
  }
  return { projectId: '', source: '' };
}

export function getLiveCapabilityStatus(stateDir) {
  const prefs = readLivePrefs(stateDir);
  const proj = discoverGcpProject(stateDir);
  const adc = readAdcJsonSafe();
  const hasEnvToken = Boolean(process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim());
  const hasAdcRefresh = Boolean(
    adc.data &&
      adc.data.type === 'authorized_user' &&
      adc.data.client_id &&
      adc.data.client_secret &&
      adc.data.refresh_token
  );
  const hasWebSocket = typeof globalThis.WebSocket === 'function';
  let authHint = 'none';
  if (hasEnvToken) authHint = 'env-token';
  else if (hasAdcRefresh) authHint = 'adc';
  else if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) authHint = cachedToken.source;

  return {
    ok: true,
    hasWebSocket,
    authReady: hasWebSocket && (hasEnvToken || hasAdcRefresh || authHint !== 'none') && Boolean(proj.projectId),
    authHint,
    projectId: proj.projectId,
    projectSource: proj.source,
    location: prefs.location,
    voiceName: prefs.voiceName,
    model: prefs.model,
    savedProjectOverride: prefs.projectId,
    options: {
      locations: ALLOWED_LIVE_LOCATIONS,
      voices: ALLOWED_LIVE_VOICES,
      models: ALLOWED_LIVE_MODELS,
    },
    activeSession: activeSession
      ? {
          sessionId: activeSession.id,
          state: activeSession.state,
          projectId: activeSession.projectId,
          location: activeSession.location,
          voiceName: activeSession.voiceName,
          model: activeSession.model,
          startedAt: activeSession.startedAt,
        }
      : null,
  };
}

async function resolveAccessTokenSilent() {
  if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim()) {
    return { token: process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim(), source: 'env-token' };
  }
  if (cachedToken && cachedToken.token && cachedToken.expiresAt > Date.now() + 120_000) {
    return { token: cachedToken.token, source: cachedToken.source };
  }
  const adc = readAdcJsonSafe();
  if (
    adc.data &&
    adc.data.type === 'authorized_user' &&
    adc.data.client_id &&
    adc.data.client_secret &&
    adc.data.refresh_token
  ) {
    try {
      const refreshed = await refreshAuthorizedUserToken(adc.data);
      cachedToken = refreshed;
      return { token: refreshed.token, source: refreshed.source };
    } catch {
      // Fall through silently to gcloud CLI fallback if available.
    }
  }
  const adcCliTok = await runGcloudSafe(['auth', 'application-default', 'print-access-token']);
  if (adcCliTok && adcCliTok.length > 20 && !/\s/.test(adcCliTok)) {
    cachedToken = { token: adcCliTok, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-adc' };
    return { token: adcCliTok, source: 'gcloud-adc' };
  }
  const userCliTok = await runGcloudSafe(['auth', 'print-access-token']);
  if (userCliTok && userCliTok.length > 20 && !/\s/.test(userCliTok)) {
    cachedToken = { token: userCliTok, expiresAt: Date.now() + 45 * 60 * 1000, source: 'gcloud-user' };
    return { token: userCliTok, source: 'gcloud-user' };
  }
  return null;
}

function buildSystemPrompt(skillsSummary) {
  const catalogBlock = skillsSummary
    ? `\nInstalled Antigravity skills (command: title):\n${skillsSummary.slice(0, 3600)}\n`
    : '';
  return [
    'You are Clawy, a warm, fast, concise voice assistant inside the WV Admin Center governance panel.',
    'Keep spoken responses natural and brief (1 to 3 short sentences) unless the user asks for more detail.',
    'When the user asks which admin playbook fits a task, ALWAYS call recommend_skills with concise keywords so clickable preview buttons appear right in the panel while you speak.',
    'When the user clearly asks you to start, check, audit, or run a dry-run task right now, call launch_in_chat with the exact prompt (and optional skill_command like /admin-iam-drift-audit or /admin-project-bootstrap).',
    'Never invent slash commands that are not in the installed skill list below.',
    catalogBlock,
  ].join('\n');
}

function pushEvent(session, evt) {
  if (session.events.length >= MAX_EVENT_QUEUE) {
    session.events.shift();
  }
  session.events.push({ ...evt, ts: Date.now() });
}

function pushAudio(session, b64, sampleRate) {
  if (!b64 || b64.length < 8) return;
  if (session.audioChunks.length >= MAX_AUDIO_QUEUE) {
    session.audioChunks.shift();
  }
  session.audioChunks.push({ data: b64, sampleRate: sampleRate || 24000 });
}

function parseSampleRate(mimeType) {
  const m = /rate=(\d{4,6})/i.exec(String(mimeType || ''));
  return m ? Number(m[1]) : 24000;
}

async function decodeWsDataToText(data) {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf-8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf-8');
  if (data && typeof data.arrayBuffer === 'function') {
    const ab = await data.arrayBuffer();
    return Buffer.from(ab).toString('utf-8');
  }
  return '';
}

export function closeLiveSession(sessionId, reason = 'user_stopped') {
  if (!activeSession) return { ok: true, closed: false };
  if (sessionId && activeSession.id !== sessionId) return { ok: true, closed: false };
  const s = activeSession;
  activeSession = null;
  s.state = 'closed';
  if (s.idleTimer) {
    clearInterval(s.idleTimer);
    s.idleTimer = null;
  }
  if (s.ws) {
    try {
      s.ws.onclose = null;
      s.ws.onerror = null;
      s.ws.onmessage = null;
      if (s.ws.readyState === 0 || s.ws.readyState === 1) {
        s.ws.close(1000, String(reason).slice(0, 60));
      }
    } catch {}
    s.ws = null;
  }
  return { ok: true, closed: true, sessionId: s.id };
}

export async function startLiveSession({ stateDir, skillsSummary, matchSkillsFn, overrides }) {
  if (typeof globalThis.WebSocket !== 'function') {
    return {
      ok: false,
      code: 'NO_WEBSOCKET',
      error: 'Built-in WebSocket is not available in this Node runtime.',
    };
  }

  const prefs = readLivePrefs(stateDir);
  const location =
    overrides && ALLOWED_LIVE_LOCATIONS.includes(overrides.location) ? overrides.location : prefs.location;
  const voiceName =
    overrides && ALLOWED_LIVE_VOICES.includes(overrides.voiceName) ? overrides.voiceName : prefs.voiceName;
  const model = overrides && ALLOWED_LIVE_MODELS.includes(overrides.model) ? overrides.model : prefs.model;

  let projectId =
    overrides && isValidGcpProject(overrides.projectId) ? overrides.projectId.trim() : '';
  let projectSource = projectId ? 'request' : '';
  if (!projectId) {
    const discovered = await resolveGcpProjectAsync(stateDir);
    projectId = discovered.projectId;
    projectSource = discovered.source;
  }

  const auth = await resolveAccessTokenSilent();
  if (!auth) {
    return {
      ok: false,
      code: 'NO_GCP_AUTH',
      projectId,
      error: 'No active Google Cloud session detected on this device for Vertex AI Live.',
    };
  }
  if (!projectId) {
    return {
      ok: false,
      code: 'NO_GCP_PROJECT',
      authSource: auth.source,
      error: 'Active Google Cloud login found, but no default GCP project ID was detected.',
    };
  }

  // Close any prior live session so at most one WebSocket stays open.
  closeLiveSession(null, 'replaced');

  const sessionId = crypto.randomBytes(16).toString('hex');
  const wsUrl = `wss://${location}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent`;
  const modelResource = `projects/${projectId}/locations/${location}/publishers/google/models/${model}`;

  const session = {
    id: sessionId,
    state: 'connecting',
    projectId,
    projectSource,
    location,
    voiceName,
    model,
    authSource: auth.source,
    startedAt: Date.now(),
    lastActivityAt: Date.now(),
    audioChunks: [],
    events: [],
    ws: null,
    idleTimer: null,
    closeReason: '',
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(setupTimer);
      resolve(payload);
    };

    const setupTimer = setTimeout(() => {
      if (activeSession && activeSession.id === sessionId) {
        closeLiveSession(sessionId, 'setup_timeout');
      } else if (session.ws) {
        try {
          session.ws.close();
        } catch {}
      }
      finish({
        ok: false,
        code: 'SETUP_TIMEOUT',
        error: `Timed out connecting to Vertex AI Live in ${location}.`,
      });
    }, SETUP_TIMEOUT_MS);

    let ws;
    try {
      ws = new globalThis.WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
    } catch (err) {
      finish({
        ok: false,
        code: 'WS_CREATE_FAILED',
        error: `Could not open Vertex AI Live socket: ${err && err.message ? err.message : String(err)}`,
      });
      return;
    }
    session.ws = ws;

    ws.onopen = () => {
      const setupPayload = {
        setup: {
          model: modelResource,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
          systemInstruction: {
            parts: [{ text: buildSystemPrompt(skillsSummary) }],
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: [
                {
                  name: 'recommend_skills',
                  description:
                    'Find and display matching installed Antigravity skills with clickable Run buttons inside the Skills panel.',
                  parameters: {
                    type: 'OBJECT',
                    properties: {
                      query: {
                        type: 'STRING',
                        description: 'Plain-English task description or keywords to match against installed skills.',
                      },
                    },
                    required: ['query'],
                  },
                },
                {
                  name: 'launch_in_chat',
                  description:
                    'Start or send a concrete task prompt into Antigravity Chat when the user asks to execute, draft, build, or run something now.',
                  parameters: {
                    type: 'OBJECT',
                    properties: {
                      prompt: {
                        type: 'STRING',
                        description: 'The full actionable prompt to send to Antigravity Chat.',
                      },
                      skill_command: {
                        type: 'STRING',
                        description: 'Optional slash command prefix such as /admin-iam-drift-audit or /admin-project-bootstrap.',
                      },
                    },
                    required: ['prompt'],
                  },
                },
              ],
            },
          ],
        },
      };
      try {
        ws.send(JSON.stringify(setupPayload));
      } catch (err) {
        finish({
          ok: false,
          code: 'SETUP_SEND_FAILED',
          error: `Failed to send setup frame: ${err && err.message ? err.message : String(err)}`,
        });
      }
    };

    ws.onmessage = async (ev) => {
      let rawText = '';
      try {
        rawText = await decodeWsDataToText(ev.data);
      } catch {
        return;
      }
      if (!rawText) return;
      let msg;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }

      if (msg.setupComplete) {
        session.state = 'ready';
        session.lastActivityAt = Date.now();
        activeSession = session;
        session.idleTimer = setInterval(() => {
          if (Date.now() - session.lastActivityAt > SESSION_IDLE_MS) {
            closeLiveSession(session.id, 'idle_timeout');
          }
        }, 10_000);
        if (typeof session.idleTimer.unref === 'function') session.idleTimer.unref();
        finish({
          ok: true,
          sessionId: session.id,
          projectId: session.projectId,
          projectSource: session.projectSource,
          location: session.location,
          voiceName: session.voiceName,
          model: session.model,
          authSource: session.authSource,
        });
        return;
      }

      const sc = msg.serverContent;
      if (sc) {
        if (sc.interrupted) {
          session.audioChunks = [];
          pushEvent(session, { type: 'interrupted' });
        }
        if (sc.inputTranscription && typeof sc.inputTranscription.text === 'string' && sc.inputTranscription.text) {
          pushEvent(session, { type: 'input_transcript', text: sc.inputTranscription.text });
        }
        if (sc.outputTranscription && typeof sc.outputTranscription.text === 'string' && sc.outputTranscription.text) {
          pushEvent(session, { type: 'output_transcript', text: sc.outputTranscription.text });
        }
        const parts = (sc.modelTurn && Array.isArray(sc.modelTurn.parts) && sc.modelTurn.parts) || [];
        for (const p of parts) {
          if (p && p.inlineData && typeof p.inlineData.data === 'string') {
            pushAudio(session, p.inlineData.data, parseSampleRate(p.inlineData.mimeType));
          }
        }
        if (sc.turnComplete) {
          pushEvent(session, { type: 'turn_complete' });
        }
      }

      const tc = msg.toolCall;
      if (tc && Array.isArray(tc.functionCalls) && tc.functionCalls.length > 0) {
        const responses = [];
        for (const fc of tc.functionCalls) {
          const name = String((fc && fc.name) || '');
          const callId = String((fc && fc.id) || '');
          const args = (fc && fc.args && typeof fc.args === 'object') ? fc.args : {};
          if (name === 'recommend_skills') {
            const q = String(args.query || '').trim().slice(0, 200);
            const matches = typeof matchSkillsFn === 'function' ? matchSkillsFn(q) : [];
            pushEvent(session, { type: 'recommend_skills', query: q, matches });
            responses.push({
              id: callId,
              name,
              response: {
                result: {
                  query: q,
                  count: matches.length,
                  skills: matches.map((m) => ({ command: m.command, title: m.title, subtitle: m.subtitle })),
                },
              },
            });
          } else if (name === 'launch_in_chat') {
            const cmd = String(args.skill_command || '').trim().slice(0, 80);
            const safeCmd = /^\/[a-z0-9][a-z0-9_-]{0,62}$/i.test(cmd) ? cmd : '';
            const rawPrompt = String(args.prompt || '').trim().slice(0, 2000);
            const fullPrompt = safeCmd && !rawPrompt.startsWith(safeCmd) ? `${safeCmd} ${rawPrompt}`.trim() : rawPrompt;
            if (fullPrompt) {
              pushEvent(session, { type: 'launch_in_chat', prompt: fullPrompt, skillCommand: safeCmd });
            }
            responses.push({
              id: callId,
              name,
              response: {
                result: { ok: Boolean(fullPrompt), launched: fullPrompt ? safeCmd || 'chat' : 'none' },
              },
            });
          } else {
            responses.push({
              id: callId,
              name,
              response: { error: `Unknown tool: ${name}` },
            });
          }
        }
        if (session.ws && session.ws.readyState === 1) {
          try {
            session.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
          } catch {}
        }
      }

      if (msg.goAway) {
        pushEvent(session, {
          type: 'go_away',
          timeLeft: msg.goAway.timeLeft || '',
        });
      }
    };

    ws.onerror = () => {
      if (!settled) {
        finish({
          ok: false,
          code: 'WS_ERROR',
          error: `Could not reach Vertex AI Live (${location}-aiplatform.googleapis.com).`,
        });
      } else {
        pushEvent(session, { type: 'error', message: 'Vertex AI Live connection encountered an error.' });
      }
    };

    ws.onclose = (ev) => {
      const code = ev && ev.code ? ev.code : 1000;
      const reason = ev && ev.reason ? String(ev.reason).slice(0, 260) : '';
      if (code === 1008 || /unauth|permission|credential/i.test(reason)) {
        cachedToken = null;
      }
      if (!settled) {
        finish({
          ok: false,
          code: code === 1008 ? 'VERTEX_AUTH_OR_MODEL' : 'WS_CLOSED',
          wsCode: code,
          error: reason || `Vertex AI Live closed (code ${code}). Confirm Vertex AI API access on project ${projectId}.`,
        });
        return;
      }
      session.state = 'closed';
      session.closeReason = reason || `Disconnected (code ${code})`;
      pushEvent(session, { type: 'closed', code, reason: session.closeReason });
      if (session.idleTimer) {
        clearInterval(session.idleTimer);
        session.idleTimer = null;
      }
    };
  });
}

export function pushLiveMicAudio(sessionId, audioBase64, sampleRate = 16000) {
  if (!SESSION_ID_RE.test(String(sessionId || '')) || !activeSession || activeSession.id !== sessionId) {
    return { ok: false, status: 404, error: 'Live session not active.' };
  }
  if (activeSession.state !== 'ready' || !activeSession.ws || activeSession.ws.readyState !== 1) {
    return { ok: false, status: 409, error: 'Live session is not open.' };
  }
  const cleanB64 = typeof audioBase64 === 'string' ? audioBase64.replace(/\s+/g, '') : '';
  if (!cleanB64 || cleanB64.length > Math.ceil((MAX_STREAM_CHUNK_BYTES * 4) / 3) + 16) {
    return { ok: false, status: 413, error: 'Audio frame empty or exceeds limit.' };
  }
  if (!/^[A-Za-z0-9+/]+=*$/.test(cleanB64)) {
    return { ok: false, status: 400, error: 'Invalid base64 audio chunk.' };
  }
  const rate = Number(sampleRate) === 24000 ? 24000 : 16000;
  activeSession.lastActivityAt = Date.now();
  try {
    activeSession.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: `audio/pcm;rate=${rate}`,
            data: cleanB64,
          },
        },
      })
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, status: 502, error: err && err.message ? err.message : 'Failed sending audio frame.' };
  }
}

export function sendLiveTextTurn(sessionId, text) {
  if (!SESSION_ID_RE.test(String(sessionId || '')) || !activeSession || activeSession.id !== sessionId) {
    return { ok: false, status: 404, error: 'Live session not active.' };
  }
  if (activeSession.state !== 'ready' || !activeSession.ws || activeSession.ws.readyState !== 1) {
    return { ok: false, status: 409, error: 'Live session is not open.' };
  }
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed || trimmed.length > MAX_TEXT_CHARS) {
    return { ok: false, status: 400, error: 'Text message empty or too long.' };
  }
  activeSession.lastActivityAt = Date.now();
  try {
    activeSession.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: trimmed }] }],
          turnComplete: true,
        },
      })
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, status: 502, error: err && err.message ? err.message : 'Failed sending text turn.' };
  }
}

export function pollLiveSession(sessionId) {
  if (!SESSION_ID_RE.test(String(sessionId || '')) || !activeSession || activeSession.id !== sessionId) {
    return { ok: true, active: false, state: 'closed', audioChunks: [], events: [] };
  }
  const s = activeSession;
  s.lastActivityAt = Date.now();
  const audioChunks = s.audioChunks.splice(0, 24);
  const events = s.events.splice(0, 32);
  const isClosed = s.state === 'closed';
  if (isClosed && s.audioChunks.length === 0 && s.events.length === 0) {
    activeSession = null;
  }
  return {
    ok: true,
    active: !isClosed,
    state: s.state,
    closeReason: s.closeReason || '',
    audioChunks,
    events,
  };
}
