// WV Admin Center Frontend v1.7.4 (Strict Safe DOM Construction, Browser-Only Cloud Run + IAP Dashboards, Corp CA Trust & HTTPS_PROXY, Windows gcloud.cmd Hardening, Frosted Playbooks, Clawy + Live, Live Per-User Tokenomics, Server-Side User Caps & MDM Policy Builder)
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LAYOUT_STORAGE_KEY = 'wv-admin-playbooks-layout';
  let STATE = null;
  let ACTIVE_TAB = 'admin';
  let ACTIVE_DASH_SUBTAB = 'adoption';
  let ACTIVE_CAT = 'All';
  let ACTIVE_ROLE_TIER = 'strict';
  let SEARCH_QUERY = '';
  let ADMIN_ASK_DRAFT = '';
  let PLAYBOOK_VIEW = 'grid';
  try {
    const savedLayout = window.localStorage && window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (savedLayout === 'list' || savedLayout === 'grid') PLAYBOOK_VIEW = savedLayout;
  } catch {}
  let USER_FILTER = '';
  let USER_STATE_FILTER = 'all';
  let TIME_RANGE = '30d';
  let LIVE_REFRESHING = false;
  let LIVE_ERROR = '';
  let LIVE_ERROR_KIND = '';
  let CORP_CA_HELP_OPEN = false;
  let LIVE_WINDOW_DAYS = 30;
  let PROJECT_DRAWER_OPEN = false;
  let EDIT_CARD_ID = null;
  let VIEW_DOC_ID = null;
  let VIEW_DOC_CONTENT = '';
  let CONFIRM_PLAYBOOK_ID = null;
  let LAYER3_OPEN = false;
  let IMPORT_OPEN = false;
  let selectedDropDay = '';

  // Ask Clawy & Vertex AI Gemini Live state
  let adminClawyDrawerOpen = false;
  let adminClawyQuery = '';
  let adminClawyMatchState = null;
  let adminClawySettingsOpen = false;
  let adminLiveState = 'idle'; // 'idle' | 'connecting' | 'live'
  let adminLiveSessionId = '';
  let adminLiveStatus = null;
  let adminLiveError = '';
  let adminLiveMuted = false;
  let adminUserTranscript = '';
  let adminModelTranscript = '';
  let adminLiveTextDraft = '';
  let adminPollTimer = null;
  let adminPollInFlight = false;
  let adminMicStream = null;
  let adminInputCtx = null;
  let adminInputProc = null;
  let adminOutputCtx = null;
  let adminNextPlayTime = 0;
  let adminActiveSources = [];

  const LIVE_LOCATIONS = ['us-central1', 'us-east1', 'us-east4', 'us-west1', 'us-south1', 'europe-west1', 'europe-west4', 'asia-northeast1', 'asia-southeast1'];
  const LIVE_MODELS = ['gemini-3.8-live', 'gemini-live-2.5-flash-native-audio'];
  const LIVE_VOICES = ['Kore', 'Aoede', 'Puck', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Zephyr'];

  const WV_ADMIN_MWF_DROPS = [
    // Week 1 (Dec 14-20, 2026 — Active Fri Dec 18 spotlights v1.7.4 Browser-Only Cloud Run + IAP Dashboards!)
    {
      id: 'wv-admin-2026-12-14-mdm',
      daySlot: 'MON',
      publishDate: '2026-12-14',
      pill: "What's New",
      badge: 'Monday Admin Drop \u00B7 /admin-mdm-policy',
      title: 'Antigravity GA MDM Policy Builder (admin_settings.json)',
      summary:
        'Design & export fail-closed admin_settings.json policies (block personal Gmail, pin WIF & GCP project, Marketplace Lock preset, Metadata-only logging protection) in the MDM Policy tab.',
      ctaLabel: 'Open MDM Policy \u2192',
      targetTab: 'mdm',
      playbookId: '',
    },
    {
      id: 'wv-admin-2026-12-16-spend-caps',
      daySlot: 'WED',
      publishDate: '2026-12-16',
      pill: "What's New",
      badge: 'Wednesday Release \u00B7 Spend-Cap v2',
      title: 'Spend-Cap v2 & Live Org Pooled WTU Clock (ratev2)',
      summary:
        'Track weekly 7-day pooled WTU countdowns, Pacific Time billing cycles, verified Model Garden pricing fallback, GCDS exclusion checks, and opt-in IAP unblock.',
      ctaLabel: 'Open Tokenomics \u2192',
      targetTab: 'tokenomics',
      playbookId: '',
    },
    {
      id: 'wv-admin-2026-12-18-browser-dashboards',
      daySlot: 'FRI',
      publishDate: '2026-12-18',
      pill: "What's New",
      badge: 'New Playbook \u00B7 /admin-deploy-dashboards',
      title: 'Browser-Only Cloud Run + IAP Dashboards (Zero Local gcloud)',
      summary:
        'Deploy the bundled zero-dependency read-only Admin Dashboards web app behind IAP (admin-dashboards-ro SA with roles/viewer + serviceUsageConsumer only) so IT Admins get live dashboards in Chrome/Edge.',
      ctaLabel: 'Deploy Browser Dashboard \u2192',
      targetTab: '',
      playbookId: 'admin-deploy-dashboards',
    },
    // Week 2 (Dec 21-27, 2026)
    {
      id: 'wv-admin-2026-12-21-browser-dashboards',
      daySlot: 'MON',
      publishDate: '2026-12-21',
      pill: "What's New",
      badge: 'Monday Admin Drop \u00B7 /admin-deploy-dashboards',
      title: 'Launch Browser-Only Admin Dashboards Behind IAP',
      summary:
        'Skip Windows proxy, CA, and local CLI friction: deploy the bundled Cloud Run + IAP dashboard app with live ratev2 WTU clocks, Spend-Cap v2 telemetry, and a dedicated read-only SA.',
      ctaLabel: 'Deploy Browser Dashboard \u2192',
      targetTab: '',
      playbookId: 'admin-deploy-dashboards',
    },
    {
      id: 'wv-admin-2026-12-23-iam-audit',
      daySlot: 'WED',
      publishDate: '2026-12-23',
      pill: "What's New",
      badge: 'Wednesday Security \u00B7 /admin-iam-drift-audit',
      title: 'Run Your Year-End 5-Point IAM & Cloud Run Drift Audit',
      summary:
        'Verify zero roles/owner or roles/editor drift, zero default Compute SAs, zero SA JSON keys, and zero unauthenticated Cloud Run services before the holiday break.',
      ctaLabel: 'Try /admin-iam-drift-audit \u2192',
      targetTab: '',
      playbookId: 'admin-iam-drift-audit',
    },
    {
      id: 'wv-admin-2026-12-25-model-lifecycle',
      daySlot: 'FRI',
      publishDate: '2026-12-25',
      pill: "What's New",
      badge: 'Friday Governance \u00B7 /admin-model-lifecycle',
      title: 'Audit Active Agents Before Disabling Gemini Models',
      summary:
        'Run the read-only Cloud Trace _AllSpans SQL report before retiring Gemini models in Feature Management so pinned agency workflows keep running.',
      ctaLabel: 'Try /admin-model-lifecycle \u2192',
      targetTab: '',
      playbookId: 'admin-model-lifecycle',
    },
    // Week 3 (Dec 28, 2026 - Jan 3, 2027)
    {
      id: 'wv-admin-2026-12-28-adoption',
      daySlot: 'MON',
      publishDate: '2026-12-28',
      pill: "What's New",
      badge: 'Monday Analytics \u00B7 /admin-adoption-dashboard',
      title: 'Export Year-End Seat Activation & Adoption Snapshot',
      summary:
        'Pull read-only Provisioned -> Active -> MAU funnels, Cloud Run IAP inventory, and _AllSpans model usage into an executive zero-clipping HTML report.',
      ctaLabel: 'Try /admin-adoption-dashboard \u2192',
      targetTab: '',
      playbookId: 'admin-adoption-dashboard',
    },
    {
      id: 'wv-admin-2026-12-30-wif-entra',
      daySlot: 'WED',
      publishDate: '2026-12-30',
      pill: "What's New",
      badge: 'Wednesday Identity \u00B7 /admin-wif-entra-setup',
      title: 'Verify 1-Provider Entra ID WIF Pool & IAP Error 701 Guard',
      summary:
        'Confirm dedicated 1-provider Microsoft Entra ID WIF pools, Authorization Code flow via Secret Manager, lowercase subject mapping, and >200-group protection.',
      ctaLabel: 'Try /admin-wif-entra-setup \u2192',
      targetTab: '',
      playbookId: 'admin-wif-entra-setup',
    },
    {
      id: 'wv-admin-2027-01-01-bootstrap',
      daySlot: 'FRI',
      publishDate: '2027-01-01',
      pill: "What's New",
      badge: 'Friday Setup \u00B7 /admin-project-bootstrap',
      title: 'Dry-Run Least-Privilege Cloud Run + IAP Setup',
      summary:
        'Generate sanitized dry-run + rollback provisioning commands for wvapp-runtime SA and deployer Security Groups (pauses before mutations).',
      ctaLabel: 'Try /admin-project-bootstrap \u2192',
      targetTab: '',
      playbookId: 'admin-project-bootstrap',
    },
    // Week 4 (Jan 4-10, 2027)
    {
      id: 'wv-admin-2027-01-04-sharepoint',
      daySlot: 'MON',
      publishDate: '2027-01-04',
      pill: "What's New",
      badge: 'Monday Connector \u00B7 /admin-sharepoint-preflight',
      title: 'Run Day-0 SharePoint Nested Subsite & Sites.Selected Check',
      summary:
        'Generate the 100% read-only Windows PowerShell pre-flight script to audit nested SPWeb subsites, BaseTemplates, and Read-first Sites.Selected roles.',
      ctaLabel: 'Try /admin-sharepoint-preflight \u2192',
      targetTab: '',
      playbookId: 'admin-sharepoint-preflight',
    },
    {
      id: 'wv-admin-2027-01-06-jan-caps',
      daySlot: 'WED',
      publishDate: '2027-01-06',
      pill: "What's New",
      badge: 'Wednesday FinOps \u00B7 /admin-user-spend-caps',
      title: 'Review January PT Billing Cycle & Weekly WTU Pool Caps',
      summary:
        'Confirm your 2027-01 Pacific Time billing cycle rolled over cleanly, inspect live ratev2 7-day WTU pools, and verify GCDS exclusion rules on deny groups.',
      ctaLabel: 'Try /admin-user-spend-caps \u2192',
      targetTab: '',
      playbookId: 'admin-user-spend-caps',
    },
    {
      id: 'wv-admin-2027-01-08-sync',
      daySlot: 'FRI',
      publishDate: '2027-01-08',
      pill: "What's New",
      badge: 'Friday Maintenance \u00B7 /wv-admin-update',
      title: 'Keep WV Admin Center Synced in <1s via SHA-256',
      summary:
        'Run a path-confined dry-run check against the latest pinned release tag over HTTPS 443 while preserving admin_audit_log.md, configs, and snapshots.',
      ctaLabel: 'Try /wv-admin-update \u2192',
      targetTab: '',
      playbookId: 'wv-admin-update',
    },
  ];

  function toLocalIsoDate(d) {
    const dt = d instanceof Date ? d : new Date(d || Date.now());
    const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const y = safe.getFullYear();
    const m = String(safe.getMonth() + 1).padStart(2, '0');
    const day = String(safe.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function mondayWeekKey(isoDateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDateStr || ''));
    if (!m) return 'default';
    const local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const diffToMon = (local.getDay() + 6) % 7;
    local.setDate(local.getDate() - diffToMon);
    return toLocalIsoDate(local);
  }

  function resolveAdminMwfCohort(nowDate) {
    const todayIso = toLocalIsoDate(nowDate);
    const sorted = WV_ADMIN_MWF_DROPS.slice().sort((a, b) => String(a.publishDate).localeCompare(String(b.publishDate)));
    const eligible = sorted.filter((d) => d.publishDate <= todayIso);
    const autoActive = eligible.length ? eligible[eligible.length - 1] : sorted[0];
    const weekKey = mondayWeekKey(autoActive.publishDate);
    const weekDrops = sorted.filter((d) => mondayWeekKey(d.publishDate) === weekKey);
    return { autoActive, weekDrops: weekDrops.length ? weekDrops : sorted.slice(0, 3) };
  }

  // Interactive Tokenomics estimator state (initialized from active project snapshot)
  let SIM = { seats: 1558, activePct: 28, pupm: 30, cloudFloor: 3500, softCap: 35 };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = String(v);
        else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'value') node.value = String(v);
        else if (k === 'checked') node.checked = Boolean(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) {
        if (c === undefined || c === null || c === false) continue;
        if (typeof c === 'string' || typeof c === 'number') node.appendChild(document.createTextNode(String(c)));
        else node.appendChild(c);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) {
        if (c) node.appendChild(c);
      }
    }
    return node;
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtOptNum(n, fallback) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return fallback || 'N/A';
    return Number(n).toLocaleString('en-US');
  }

  function fmtUsd(n) {
    return '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function fmtOptUsd(n, fallback) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return fallback || 'N/A';
    return '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function fmtUsdExact(n) {
    return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtCompactTokens(n) {
    const num = Number(n || 0);
    if (!Number.isFinite(num) || num === 0) return '0';
    if (num >= 1e9) return (num / 1e9).toFixed(2) + 'B';
    if (num >= 1e6) return (num / 1e6).toFixed(1) + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(1) + 'K';
    return String(Math.round(num));
  }

  function pct(part, total) {
    return total > 0 ? Math.max(0, Math.min(100, (part / total) * 100)) : 0;
  }

  function hasActiveProject() {
    const pid = STATE && STATE.config && STATE.config.projectId;
    return Boolean(pid && !String(pid).startsWith('<'));
  }

  function applyProjectContext(promptText) {
    let out = String(promptText || '');
    const cfg = (STATE && STATE.config) || {};
    if (hasActiveProject()) {
      out = out.replace(/<YOUR_PROJECT_ID>/g, cfg.projectId);
      out = out.replace(/<YOUR_REGION>/g, cfg.region || 'us-east4');
    }
    return out;
  }

  function toggleAdminClawy() {
    adminClawyDrawerOpen = !adminClawyDrawerOpen;
    if (adminClawyDrawerOpen && ADMIN_ASK_DRAFT && ADMIN_ASK_DRAFT.trim()) {
      adminClawyQuery = ADMIN_ASK_DRAFT.trim();
      matchAdminLocalPlaybooks(adminClawyQuery);
    }
    render();
  }

  function matchAdminLocalPlaybooks(rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) {
      adminClawyMatchState = null;
      return;
    }
    const pool = (STATE && STATE.playbooks) || [];
    const stop = new Set(['the', 'and', 'for', 'with', 'how', 'can', 'what', 'which', 'help', 'helps', 'skill', 'skills', 'playbook', 'playbooks', 'need', 'want', 'this', 'that', 'from']);
    const tokens = q.replace(/[^a-z0-9/_-]+/g, ' ').split(/\s+/).filter((t) => t.length >= 2 && !stop.has(t));
    const ranked = pool
      .map((pb) => {
        const hay = [pb.id, '/' + pb.id, pb.title, pb.summary, pb.category, pb.risk, pb.roles, pb.prompt].join(' ').toLowerCase();
        let score = hay.includes(q) ? 10 : 0;
        for (const tok of tokens) {
          if (pb.id.includes(tok) || ('/' + pb.id).includes(tok)) score += 5;
          else if (String(pb.title || '').toLowerCase().includes(tok)) score += 3;
          else if (hay.includes(tok)) score += 1;
        }
        return { pb, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => ({
        id: x.pb.id,
        command: '/' + x.pb.id,
        title: x.pb.title,
        subtitle: x.pb.summary,
        prompt: x.pb.prompt,
        risk: x.pb.risk,
      }));

    adminClawyMatchState = {
      mode: 'matches',
      query: rawQuery.trim(),
      message: ranked.length > 0 ? 'Top matching Admin playbook' + (ranked.length === 1 ? '' : 's') + ':' : 'No exact playbook keyword matched \u2014 run directly in Antigravity Chat below.',
      matches: ranked,
      promptToSend: rawQuery.trim(),
    };
  }

  function adminFloatToPcm16Base64(float32, inRate, outRate) {
    const ratio = inRate > outRate ? inRate / outRate : 1;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    const buf = new ArrayBuffer(outLen * 2);
    const view = new DataView(buf);
    for (let i = 0; i < outLen; i++) {
      const sample = Math.max(-1, Math.min(1, float32[Math.floor(i * ratio)] || 0));
      view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return window.btoa(bin);
  }

  function setAdminLiveMeter(level) {
    const bars = document.querySelectorAll('.clawy-bar');
    const clamped = Math.max(0.12, Math.min(1, Number(level) || 0.12));
    bars.forEach((b, idx) => {
      const scale = idx === 2 ? 1 : idx === 1 || idx === 3 ? 0.78 : 0.55;
      b.style.height = Math.round(6 + clamped * 20 * scale) + 'px';
    });
  }

  function clearAdminPlayback() {
    for (const src of adminActiveSources) {
      try { src.stop(); } catch {}
    }
    adminActiveSources = [];
    if (adminOutputCtx) adminNextPlayTime = adminOutputCtx.currentTime;
  }

  function enqueueAdminPcmPlayback(base64Data, sampleRate) {
    if (!base64Data || typeof window.atob !== 'function') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const rate = Number(sampleRate) || 24000;
    if (!adminOutputCtx) {
      adminOutputCtx = new AudioCtx({ sampleRate: rate });
      adminNextPlayTime = adminOutputCtx.currentTime;
    }
    const bin = window.atob(base64Data);
    const len = Math.floor(bin.length / 2);
    if (len === 0) return;
    const audioBuf = adminOutputCtx.createBuffer(1, len, rate);
    const channel = audioBuf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const lo = bin.charCodeAt(i * 2);
      const hi = bin.charCodeAt(i * 2 + 1);
      let s = (hi << 8) | lo;
      if (s >= 0x8000) s -= 0x10000;
      const f = s / 0x8000;
      channel[i] = f;
      if (Math.abs(f) > peak) peak = Math.abs(f);
    }
    setAdminLiveMeter(peak);
    const src = adminOutputCtx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(adminOutputCtx.destination);
    const startAt = Math.max(adminOutputCtx.currentTime + 0.02, adminNextPlayTime);
    src.start(startAt);
    adminNextPlayTime = startAt + audioBuf.duration;
    adminActiveSources.push(src);
    src.onended = () => {
      adminActiveSources = adminActiveSources.filter((x) => x !== src);
    };
  }

  function teardownAdminLiveAudio() {
    if (adminPollTimer) {
      clearInterval(adminPollTimer);
      adminPollTimer = null;
    }
    adminPollInFlight = false;
    clearAdminPlayback();
    if (adminInputProc) {
      try { adminInputProc.disconnect(); } catch {}
      adminInputProc = null;
    }
    if (adminInputCtx) {
      try { adminInputCtx.close(); } catch {}
      adminInputCtx = null;
    }
    if (adminMicStream) {
      try { adminMicStream.getTracks().forEach((t) => t.stop()); } catch {}
      adminMicStream = null;
    }
    if (adminOutputCtx) {
      try { adminOutputCtx.close(); } catch {}
      adminOutputCtx = null;
    }
  }

  async function startAdminMic() {
    if (!navigator || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Live connected in text mode (microphone unavailable in this frame).');
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      adminMicStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      adminInputCtx = new AudioCtx();
      const src = adminInputCtx.createMediaStreamSource(adminMicStream);
      adminInputProc = adminInputCtx.createScriptProcessor(4096, 1, 1);
      adminInputProc.onaudioprocess = (ev) => {
        if (adminLiveState !== 'live' || !adminLiveSessionId || adminLiveMuted) return;
        const data = ev.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        setAdminLiveMeter(Math.sqrt(sum / data.length) * 3.2);
        const b64 = adminFloatToPcm16Base64(data, adminInputCtx.sampleRate || 48000, 16000);
        fetch('/api/clawy/live/audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: adminLiveSessionId, audioBase64: b64, sampleRate: 16000 }),
        }).catch(() => {});
      };
      src.connect(adminInputProc);
      adminInputProc.connect(adminInputCtx.destination);
    } catch {
      showToast('Microphone permission denied \u2014 use Live text input below.');
    }
  }

  function updateAdminLiveTranscripts() {
    const uNode = document.getElementById('clawy-user-transcript');
    const mNode = document.getElementById('clawy-model-transcript');
    if (uNode) uNode.textContent = adminUserTranscript ? 'You: ' + adminUserTranscript : 'Listening \u2014 ask about any WV Admin playbook or GCP check...';
    if (mNode) mNode.textContent = adminModelTranscript ? 'Clawy: ' + adminModelTranscript : '';
  }

  async function pollAdminLiveOnce() {
    if (adminLiveState !== 'live' || !adminLiveSessionId || adminPollInFlight) return;
    adminPollInFlight = true;
    try {
      const res = await fetch('/api/clawy/live/poll?sessionId=' + encodeURIComponent(adminLiveSessionId));
      const data = await res.json();
      if (!data) return;
      let rerenderNeeded = false;
      for (const ev of data.events || []) {
        if (!ev || !ev.type) continue;
        if (ev.type === 'interrupted') {
          clearAdminPlayback();
          adminModelTranscript = '';
          updateAdminLiveTranscripts();
        } else if (ev.type === 'input_transcript') {
          if (adminModelTranscript) {
            adminUserTranscript = '';
            adminModelTranscript = '';
          }
          adminUserTranscript = (adminUserTranscript + ev.text).slice(-280);
          updateAdminLiveTranscripts();
        } else if (ev.type === 'output_transcript') {
          adminModelTranscript = (adminModelTranscript + ev.text).slice(-420);
          updateAdminLiveTranscripts();
        } else if (ev.type === 'recommend_skills' && Array.isArray(ev.matches) && ev.matches.length > 0) {
          adminClawyMatchState = {
            mode: 'matches',
            query: ev.query || adminUserTranscript || 'voice request',
            message: 'Clawy matched ' + ev.matches.length + ' Admin playbook' + (ev.matches.length === 1 ? '' : 's') + ' live:',
            matches: ev.matches.map((m) => {
              const found = ((STATE && STATE.playbooks) || []).find((p) => p.id === m.id);
              return { ...m, prompt: found ? found.prompt : m.command, risk: found ? found.risk : '' };
            }),
          };
          rerenderNeeded = true;
        } else if (ev.type === 'launch_in_chat' && ev.prompt) {
          adminClawyMatchState = {
            mode: 'launched',
            query: ev.skillCommand || 'Antigravity Chat',
            message: 'Launched in chat: ' + ev.prompt,
            matches: [],
          };
          runInAgent(ev.prompt);
          rerenderNeeded = true;
        } else if (ev.type === 'go_away') {
          showToast('Live session nearing 10-minute Vertex AI limit \u2014 click Live to reconnect.');
        } else if (ev.type === 'closed') {
          teardownAdminLiveAudio();
          adminLiveSessionId = '';
          adminLiveState = 'idle';
          showToast(ev.reason || 'Live session ended.');
          rerenderNeeded = true;
        }
      }
      for (const ch of data.audioChunks || []) {
        enqueueAdminPcmPlayback(ch.data, ch.sampleRate);
      }
      if (!data.active && adminLiveState === 'live') {
        teardownAdminLiveAudio();
        adminLiveSessionId = '';
        adminLiveState = 'idle';
        rerenderNeeded = true;
      }
      if (rerenderNeeded) render();
    } catch {} finally {
      adminPollInFlight = false;
    }
  }

  async function startAdminLive() {
    adminClawyDrawerOpen = true;
    adminLiveState = 'connecting';
    adminLiveError = '';
    adminUserTranscript = '';
    adminModelTranscript = '';
    render();
    try {
      const cfg = (STATE && STATE.config) || {};
      const bodyPayload = hasActiveProject() ? { projectId: cfg.projectId } : {};
      const resRaw = await fetch('/api/clawy/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const res = await resRaw.json();
      if (!res || !res.ok || !res.sessionId) {
        adminLiveState = 'idle';
        adminLiveError = (res && res.error) || 'Could not start Gemini Live. Open Live Settings to configure your GCP Project ID and Vertex AI ADC.';
        adminClawySettingsOpen = true;
        showToast('Gemini Live requires a GCP project & Vertex AI ADC.');
        render();
        return;
      }
      adminLiveSessionId = res.sessionId;
      adminLiveState = 'live';
      adminLiveMuted = false;
      render();
      await startAdminMic();
      if (typeof setInterval === 'function') {
        adminPollTimer = setInterval(pollAdminLiveOnce, 180);
      }
      showToast('Clawy Live connected.');
    } catch {
      adminLiveState = 'idle';
      adminLiveError = 'Unable to connect to Vertex AI Gemini Live.';
      showToast(adminLiveError);
      render();
    }
  }

  async function stopAdminLive(silent) {
    const sid = adminLiveSessionId;
    teardownAdminLiveAudio();
    adminLiveSessionId = '';
    adminLiveState = 'idle';
    if (sid) {
      await fetch('/api/clawy/live/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      }).catch(() => {});
    }
    if (!silent) {
      showToast('Stopped Clawy Live.');
      render();
    }
  }

  function makeAdminClawyAvatar(cls) {
    const uri = (STATE && STATE.clawyMascotDataUri) || '/api/clawy-mascot';
    const img = el('img', { className: cls || 'ask-clawy-avatar', src: uri, alt: 'Clawy' });
    img.addEventListener('error', () => {
      if (img.parentNode) {
        img.parentNode.insertBefore(el('span', { className: 'clawy-avatar-fallback', text: 'WV' }), img);
        img.parentNode.removeChild(img);
      }
    });
    return img;
  }

  function buildAdminClawyDrawer() {
    if (!adminClawyDrawerOpen) return null;
    const status = adminLiveStatus || (STATE && STATE.liveStatus) || {};
    const prefs = (status && status.prefs) || {};
    const cfg = (STATE && STATE.config) || {};
    const effectiveProject = (hasActiveProject() ? cfg.projectId : '') || status.projectId || prefs.projectId || '';

    const askIn = el('input', {
      className: 'input',
      id: 'admin-clawy-ask-input',
      type: 'text',
      placeholder: 'Ask Clawy in plain English (e.g. "audit IAM drift", "Entra WIF Error 701", "bootstrap IAP")...',
      value: adminClawyQuery,
      style: 'flex:1;',
    });
    askIn.addEventListener('input', (ev) => {
      adminClawyQuery = ev.target.value || '';
    });
    askIn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        matchAdminLocalPlaybooks(adminClawyQuery);
        render();
      }
    });

    const parts = [
      el('div', { className: 'card-head', style: 'margin-bottom:6px;' }, [
        el('div', { style: 'display:flex;align-items:center;gap:10px;min-width:0;' }, [
          makeAdminClawyAvatar('clawy-avatar'),
          el('div', null, [
            el('div', { className: 'card-title', text: 'Ask Clawy \u00B7 WV Admin Playbook Guide' }),
            el('div', {
              className: 'card-sub',
              text: effectiveProject
                ? 'Vertex Live project: ' + effectiveProject + ' \u00B7 ' + (status.model || prefs.model || 'gemini-3.8-live')
                : 'Plain-English Admin playbook matcher ready \u00B7 set a GCP project above or in Live Settings',
            }),
          ]),
        ]),
        el('div', { className: 'topbar-actions' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-sm btn-live' + (adminLiveState === 'live' ? ' is-live' : ''),
            'data-cta': 'clawy-drawer-live',
            text: adminLiveState === 'live' ? 'Stop Live' : adminLiveState === 'connecting' ? 'Connecting...' : 'Start Live',
            onClick: () => (adminLiveState === 'idle' ? startAdminLive() : stopAdminLive(false)),
          }),
          adminLiveState === 'live'
            ? el('button', {
                type: 'button',
                className: 'btn btn-sm',
                'data-cta': 'clawy-drawer-mute',
                text: adminLiveMuted ? 'Unmute' : 'Mute',
                onClick: () => {
                  adminLiveMuted = !adminLiveMuted;
                  showToast(adminLiveMuted ? 'Microphone muted.' : 'Microphone active.');
                  render();
                },
              })
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            'data-cta': 'clawy-settings-toggle',
            text: adminClawySettingsOpen ? 'Hide Settings' : 'Live Settings',
            onClick: () => {
              adminClawySettingsOpen = !adminClawySettingsOpen;
              render();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            'data-cta': 'clawy-close',
            text: 'Close \u00D7',
            onClick: () => {
              adminClawyDrawerOpen = false;
              render();
            },
          }),
        ]),
      ]),
      el('div', { className: 'clawy-ask-row' }, [
        askIn,
        el('button', {
          type: 'button',
          className: 'ai-sky-pill',
          'data-cta': 'clawy-find-playbook',
          text: 'Find Playbook',
          onClick: () => {
            if (!adminClawyQuery.trim()) {
              showToast('Describe what you want to check or provision first.');
              return;
            }
            matchAdminLocalPlaybooks(adminClawyQuery);
            render();
          },
        }),
      ]),
    ];

    if (adminLiveState === 'live') {
      const liveIn = el('input', {
        className: 'input',
        type: 'text',
        placeholder: 'Or type a turn to Clawy Live...',
        value: adminLiveTextDraft,
        style: 'flex:1;',
      });
      liveIn.addEventListener('input', (ev) => {
        adminLiveTextDraft = ev.target.value || '';
      });
      parts.push(
        el('div', { className: 'clawy-live-box' }, [
          el('div', { className: 'clawy-meter', 'aria-hidden': 'true' }, [
            el('span', { className: 'clawy-bar' }),
            el('span', { className: 'clawy-bar' }),
            el('span', { className: 'clawy-bar' }),
            el('span', { className: 'clawy-bar' }),
            el('span', { className: 'clawy-bar' }),
          ]),
          el('div', { id: 'clawy-user-transcript', style: 'font-size:12px;color:var(--text-muted);', text: adminUserTranscript ? 'You: ' + adminUserTranscript : 'Listening \u2014 ask about any WV Admin playbook or GCP check...' }),
          el('div', { id: 'clawy-model-transcript', className: 'clawy-reply-text', text: adminModelTranscript ? 'Clawy: ' + adminModelTranscript : '' }),
          el('div', { className: 'clawy-ask-row' }, [
            liveIn,
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              text: 'Send Live Turn',
              onClick: async () => {
                const t = adminLiveTextDraft.trim();
                if (!t) return;
                adminLiveTextDraft = '';
                await fetch('/api/clawy/live/text', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ sessionId: adminLiveSessionId, text: t }),
                });
                adminUserTranscript = t;
                render();
              },
            }),
          ]),
        ])
      );
    }

    if (adminLiveError) {
      parts.push(el('div', { className: 'clawy-error', text: adminLiveError }));
    }

    if (adminClawySettingsOpen) {
      const projIn = el('input', { className: 'input', type: 'text', placeholder: 'my-agency-project-id', value: status.savedProjectOverride || prefs.projectId || effectiveProject || '' });
      const locSel = el('select', { className: 'select' }, LIVE_LOCATIONS.map((l) => el('option', { value: l, text: l })));
      locSel.value = status.location || prefs.location || 'us-central1';
      const modSel = el('select', { className: 'select' }, LIVE_MODELS.map((m) => el('option', { value: m, text: m })));
      modSel.value = status.model || prefs.model || 'gemini-3.8-live';
      const voiceSel = el('select', { className: 'select' }, LIVE_VOICES.map((v) => el('option', { value: v, text: v })));
      voiceSel.value = status.voiceName || prefs.voiceName || 'Kore';
      parts.push(
        el('div', { className: 'clawy-settings' }, [
          el('div', { className: 'clawy-settings-grid' }, [
            el('label', { style: 'font-size:11.5px;color:var(--text-muted);' }, ['GCP Project ID', projIn]),
            el('label', { style: 'font-size:11.5px;color:var(--text-muted);' }, ['Vertex Region', locSel]),
            el('label', { style: 'font-size:11.5px;color:var(--text-muted);' }, ['Live Model', modSel]),
            el('label', { style: 'font-size:11.5px;color:var(--text-muted);' }, ['Voice', voiceSel]),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Save Live Settings',
            onClick: async () => {
              try {
                const resRaw = await fetch('/api/clawy/live/prefs', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    projectId: projIn.value.trim(),
                    location: locSel.value,
                    model: modSel.value,
                    voiceName: voiceSel.value,
                  }),
                });
                const r = await resRaw.json();
                if (r && r.ok) {
                  adminLiveStatus = r.status;
                  adminLiveError = '';
                  adminClawySettingsOpen = false;
                  showToast('Saved shared Gemini Live settings.');
                  render();
                } else {
                  showToast((r && r.error) || 'Invalid Live preferences.');
                }
              } catch (err) {
                showToast('Save failed: ' + err.message);
              }
            },
          }),
        ])
      );
    }

    if (adminClawyMatchState) {
      const matchRows = (adminClawyMatchState.matches || []).map((m) =>
        el('div', { className: 'clawy-match' }, [
          el('div', { style: 'flex:1;min-width:0;' }, [
            el('strong', { text: m.command + ' \u00B7 ' + m.title }),
            el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: m.subtitle || '' }),
          ]),
          el('button', {
            type: 'button',
            className: 'ai-sky-pill',
            text: 'Preview & Run \u2192',
            onClick: () => {
              if (m.id) {
                CONFIRM_PLAYBOOK_ID = m.id;
                render();
              } else {
                runInAgent(m.prompt || (m.command + ' ' + (adminClawyMatchState.query || '')));
              }
            },
          }),
        ])
      );
      parts.push(
        el('div', { className: 'clawy-results' }, [
          el('div', { style: 'font-size:12px;color:var(--text-muted);', text: adminClawyMatchState.message }),
          ...matchRows,
          adminClawyMatchState.promptToSend
            ? el('button', {
                type: 'button',
                className: 'btn btn-sm',
                text: 'Run Dry-Run Prompt in Chat \u2192',
                onClick: () => runInAgent(adminClawyMatchState.promptToSend),
              })
            : null,
        ])
      );
    }

    return el('section', { className: 'card clawy-drawer', id: 'admin-clawy-drawer' }, parts);
  }

  function buildFrostedAskPill(opts) {
    const cfg = (STATE && STATE.config) || {};
    const UI = window.WVShowcaseUI;
    const isPlaybooks = opts && opts.mode === 'playbooks';

    const inp = el('input', {
      type: 'search',
      id: isPlaybooks ? 'playbooks-search-input' : 'admin-ask-input',
      value: isPlaybooks ? SEARCH_QUERY : ADMIN_ASK_DRAFT,
      placeholder: isPlaybooks
        ? 'Filter playbooks by name, /command, or guardrail...'
        : hasActiveProject()
          ? 'Ask Admin Center or /admin-* for ' + cfg.projectId + ' (dry-run + rollback)...'
          : 'Ask Clawy, search 7 admin playbooks, or enter a /admin-* command...',
    });

    const submitAsk = () => {
      const q = (inp.value || '').trim();
      if (!q) {
        inp.focus();
        return;
      }
      if (isPlaybooks) {
        SEARCH_QUERY = q;
        render();
        return;
      }
      const prefix = hasActiveProject() ? '[Target GCP Project: ' + cfg.projectId + ' | Region: ' + (cfg.region || 'us-east4') + '] ' : '';
      ADMIN_ASK_DRAFT = '';
      inp.value = '';
      runInAgent(prefix + q + ' Print exact dry-run and rollback commands first; pause before any mutating command.');
    };

    inp.addEventListener('input', (e) => {
      if (isPlaybooks) {
        SEARCH_QUERY = e.target.value || '';
        render();
      } else {
        ADMIN_ASK_DRAFT = e.target.value || '';
      }
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !isPlaybooks) {
        e.preventDefault();
        submitAsk();
      }
    });

    const liveLabel = adminLiveState === 'live' ? 'Stop Live' : adminLiveState === 'connecting' ? 'Connecting...' : 'Live';
    const liveIconNode = UI ? UI.buildLiveWaveIcon() : el('span', { text: '\uD83C\uDF99' });

    const actions = [
      isPlaybooks && opts && opts.countLabel
        ? el('span', { className: 'wv-count-pill', text: opts.countLabel })
        : null,
      el('button', {
        type: 'button',
        id: isPlaybooks ? 'btn-pb-ask-clawy' : 'btn-admin-ask-clawy',
        className: 'btn btn-sm btn-clawy' + (adminClawyDrawerOpen ? ' active-clawy-btn' : ''),
        'data-cta': 'admin-ask-clawy',
        text: 'Clawy',
        onClick: toggleAdminClawy,
      }),
      el('button', {
        type: 'button',
        id: isPlaybooks ? 'btn-pb-clawy-live' : 'btn-admin-clawy-live',
        className: 'btn btn-sm btn-live' + (adminLiveState === 'live' ? ' is-live' : adminLiveState === 'connecting' ? ' is-connecting' : ''),
        'data-cta': 'admin-clawy-live',
        title: adminLiveState === 'live' ? 'Stop Vertex AI Gemini Live' : 'Launch Vertex AI Gemini Live voice assistant',
        onClick: () => (adminLiveState === 'idle' ? startAdminLive() : stopAdminLive(false)),
      }, [liveIconNode, liveLabel]),
      !isPlaybooks
        ? el('button', {
            type: 'button',
            className: 'ai-sky-pill',
            id: 'btn-admin-ask-submit',
            'data-cta': 'admin-ask-submit',
            text: 'Run Dry-Run \u2192',
            onClick: submitAsk,
          })
        : null,
    ].filter(Boolean);

    return el('div', { className: 'wv-search-pill hub-ask-pill' }, [
      el('button', {
        type: 'button',
        className: 'ask-clawy-btn',
        id: isPlaybooks ? 'btn-pb-clawy-avatar' : 'btn-admin-clawy-avatar',
        title: 'Toggle Ask Clawy playbook assistant',
        onClick: toggleAdminClawy,
      }, [makeAdminClawyAvatar('ask-clawy-avatar')]),
      inp,
      el('div', { className: 'hub-ask-actions' }, actions),
    ]);
  }

  async function copyTextSafe(text) {
    const str = String(text || '');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}
    try {
      if (document.body && typeof document.execCommand === 'function') {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', 'readonly');
        ta.setAttribute('style', 'position:fixed;opacity:0;pointer-events:none;');
        document.body.appendChild(ta);
        ta.focus();
        if (typeof ta.select === 'function') ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Boolean(ok);
      }
    } catch {}
    return false;
  }

  async function runInAgent(rawPrompt, title) {
    const finalPrompt = applyProjectContext(rawPrompt).trim();
    if (!finalPrompt) {
      showToast('Enter a prompt or pick a playbook first.');
      return;
    }
    const convTitle = title || 'WV Admin Center';
    try {
      if (window.sidecar && window.sidecar.agent) {
        if (window.sidecar.conversationId && typeof window.sidecar.agent.sendMessage === 'function') {
          await window.sidecar.agent.sendMessage(finalPrompt);
          if (window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
            window.sidecar.ui.toggleConversation(window.sidecar.conversationId);
          }
          showToast('Sent to Antigravity chat');
          return;
        }
        if (typeof window.sidecar.agent.startConversation === 'function') {
          const created = await window.sidecar.agent.startConversation(finalPrompt, convTitle);
          if (created && created.conversationId && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
            window.sidecar.ui.toggleConversation(created.conversationId);
          }
          showToast('Started new conversation');
          return;
        }
      }
      if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
        window.sidecar.ui.toggleConversation('new', { initialPrompt: finalPrompt, title: convTitle });
        showToast('Opened conversation with prompt');
        return;
      }
    } catch {}
    if (await copyTextSafe(finalPrompt)) {
      showToast('Copied prompt to clipboard');
      return;
    }
    showToast('Ready: paste prompt into Antigravity chat');
  }

  function buildLineChart(series, opts) {
    const vals = Array.isArray(series) && series.length ? series.map(Number) : [0, 0];
    const w = 320;
    const h = 104;
    const padL = 8;
    const padR = 32;
    const padT = 10;
    const padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(opts && opts.max ? opts.max : 1, ...vals);
    const minVal = opts && typeof opts.min === 'number' ? opts.min : 0;
    const span = Math.max(0.0001, maxVal - minVal);
    const strokeColor = (opts && opts.color) || '#1a73e8';

    const gridLines = [];
    for (let i = 0; i <= 2; i++) {
      const y = padT + (plotH * i) / 2;
      const tickVal = maxVal - (span * i) / 2;
      gridLines.push(svgEl('line', { x1: padL, y1: y, x2: padL + plotW, y2: y, stroke: 'var(--border)', 'stroke-width': '1' }));
      const lbl = svgEl('text', { x: padL + plotW + 4, y: y + 3, fill: 'var(--text-muted)', 'font-size': '9' });
      lbl.textContent = (opts && opts.suffix) ? Math.round(tickVal) + opts.suffix : (tickVal >= 10 ? Math.round(tickVal) : tickVal.toFixed(1));
      gridLines.push(lbl);
    }

    const pts = vals.map((v, idx) => {
      const x = padL + (vals.length > 1 ? (plotW * idx) / (vals.length - 1) : plotW / 2);
      const y = padT + plotH - ((v - minVal) / span) * plotH;
      return [x, y];
    });
    const polyPts = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const areaPts = `${padL},${padT + plotH} ${polyPts} ${pts[pts.length - 1][0].toFixed(1)},${padT + plotH}`;

    const children = [
      ...gridLines,
      svgEl('polygon', { points: areaPts, fill: strokeColor, 'fill-opacity': '0.09' }),
      svgEl('polyline', { points: polyPts, fill: 'none', stroke: strokeColor, 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      svgEl('circle', { cx: pts[pts.length - 1][0].toFixed(1), cy: pts[pts.length - 1][1].toFixed(1), r: '3.2', fill: strokeColor })
    ];

    const svg = svgEl('svg', { class: 'chart-svg', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': (opts && opts.label) || 'Trend chart' }, children);
    return el('div', { className: 'chart-box' }, [
      svg,
      el('div', { className: 'chart-legend' }, [
        el('span', { text: (opts && opts.legend) || '' }),
        el('span', { text: 'Latest: ' + vals[vals.length - 1] + ((opts && opts.suffix) || '') })
      ])
    ]);
  }

  async function setActiveProject(projectId, region) {
    const pid = String(projectId || '').trim();
    if (!pid) { showToast('Enter a valid GCP Project ID'); return; }
    try {
      const res = await fetch('/api/project/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: pid, region: region || 'us-east4' })
      });
      const out = await res.json();
      if (!out.ok) { showToast(out.error || 'Invalid Project ID'); return; }
      STATE.config = out.config;
      if (out.snapshot) {
        STATE.snapshot = out.snapshot;
        syncSimFromSnapshot();
      }
      PROJECT_DRAWER_OPEN = false;
      renderProjectHeader();
      render();
      showToast('Active project switched to ' + pid);
    } catch {
      showToast('Could not update project');
    }
  }

  function syncSimFromSnapshot() {
    const snap = STATE && STATE.snapshot;
    if (!snap) return;
    const f = snap.funnel || {};
    const tk = snap.tokenomics || {};
    SIM = {
      seats: Number(tk.seats || f.active || 1558),
      activePct: Math.round(pct(Number(f.active || 1558), Number(f.provisioned || 5660))) || 28,
      pupm: Number(tk.listPupmUsd || 30),
      cloudFloor: Number(tk.monthlyCloudFloorUsd || 3500),
      softCap: Number(tk.perUserSoftCapUsd || 35)
    };
  }

  async function refreshLiveDashboards(nextWindowDays) {
    if (LIVE_REFRESHING) return;
    const cfg = (STATE && STATE.config) || {};
    if (!hasActiveProject()) {
      PROJECT_DRAWER_OPEN = true;
      renderProjectHeader();
      showToast('Select or enter a GCP Project ID first');
      return;
    }
    const winDays = [7, 30, 90].includes(Number(nextWindowDays)) ? Number(nextWindowDays) : LIVE_WINDOW_DAYS;
    LIVE_WINDOW_DAYS = winDays;
    LIVE_REFRESHING = true;
    LIVE_ERROR = '';
    LIVE_ERROR_KIND = '';
    render();
    try {
      const res = await fetch('/api/dashboards/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: cfg.projectId, windowDays: winDays })
      });
      const out = await res.json().catch(() => ({ ok: false, error: 'Invalid response from live telemetry endpoint.' }));
      if (out && out.auth) STATE.auth = out.auth;
      if (!res.ok || !out.ok || !out.snapshot) {
        LIVE_ERROR = (out && out.error) || ('Live refresh failed (HTTP ' + res.status + ').');
        LIVE_ERROR_KIND = (out && out.errorKind) || '';
        showToast(LIVE_ERROR);
      } else {
        STATE.snapshot = out.snapshot;
        IMPORT_OPEN = false;
        syncSimFromSnapshot();
        showToast('Refreshed live GCP REST telemetry for ' + cfg.projectId);
      }
    } catch (err) {
      LIVE_ERROR = String((err && err.message) || err || 'Network error while querying GCP REST APIs.');
      LIVE_ERROR_KIND = '';
      showToast('Live refresh failed \u2014 see error banner');
    } finally {
      LIVE_REFRESHING = false;
      render();
    }
  }

  function buildCorpCaHelpDrawer() {
    const corpCa = (STATE && STATE.corpCa) || {};
    const loadedCount = Array.isArray(corpCa.loadedFiles) ? corpCa.loadedFiles.length : 0;
    const certCount = Number(corpCa.extraCertCount || 0);
    const statusText = loadedCount > 0
      ? 'Corp Root CA Trusted (' + loadedCount + ' file(s), ' + certCount + ' PEM cert(s) merged with Node root CAs)'
      : 'Default OS/Node Root CAs active (~/.gemini/config/.corp-ca.pem & C:\\ProgramData\\Google\\corp-ca.pem auto-loaded if present; restart not required)';

    return el('div', { id: 'corp-ca-help-drawer', className: 'card drawer-card', style: 'margin-top:10px;background:var(--bg-subtle);' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:6px;' }, [
        el('div', null, [
          el('strong', { style: 'font-size:12.5px;', text: 'Corporate Root CA, HTTPS_PROXY & Zero-Workstation Option' }),
          el('div', { className: 'card-sub', text: statusText })
        ]),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Close', onClick: () => { CORP_CA_HELP_OPEN = false; render(); } })
      ]),
      el('div', { className: 'hub-notice', text: '1. Root CA PEM: Place your agency proxy Root CA at ~/.gemini/config/.corp-ca.pem (macOS/Linux) or C:\\ProgramData\\Google\\corp-ca.pem (Windows), or set NODE_EXTRA_CA_CERTS / SSL_CERT_FILE / CURL_CA_BUNDLE. HTTPS_PROXY and NO_PROXY are honored automatically.' }),
      el('div', { className: 'hub-notice', style: 'margin-top:6px;', text: '2. Zero-Workstation-Setup Option: For locked-down Windows laptops where IT does not want gcloud installed locally, run /admin-deploy-dashboards to deploy the bundled read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, zero local gcloud/Python/OAuth setup).' })
    ]);
  }

  async function loadState() {
    try {
      const res = await fetch('/api/state');
      STATE = await res.json();
      syncSimFromSnapshot();
    } catch {
      STATE = { ok: false, config: {}, corpCa: {}, prefs: {}, gcloud: { configs: [] }, tasks: [], announcements: { announcements: [] }, playbooks: [], roleTiers: [], auditTail: [] };
    }
    renderProjectHeader();
    render();
  }

  function renderProjectHeader() {
    const pill = document.getElementById('project-pill-label');
    const dot = document.getElementById('project-dot');
    const drawer = document.getElementById('project-drawer');
    if (!pill || !dot || !drawer) return;
    const cfg = (STATE && STATE.config) || {};
    if (hasActiveProject()) {
      pill.textContent = cfg.projectId + ' (' + (cfg.region || 'us-east4') + ')';
      dot.classList.add('active');
    } else {
      pill.textContent = 'Set Project ID';
      dot.classList.remove('active');
    }
    drawer.textContent = '';
    if (!PROJECT_DRAWER_OPEN) {
      drawer.classList.add('hidden');
      return;
    }
    drawer.classList.remove('hidden');

    const inp = el('input', { className: 'input', style: 'max-width:260px;', placeholder: 'my-agency-project-id', value: hasActiveProject() ? cfg.projectId : '' });
    const regSel = el('select', {
      id: 'default-deploy-region-select',
      className: 'select',
      style: 'max-width:150px;',
      'aria-label': 'Default Deploy Region',
      title: 'Sets default Cloud Run / Playbook region. Dashboards & Tokenomics always query project-wide across Discovery Engine global + us.'
    }, ['us-east4', 'us-central1', 'us-west1', 'us-east1', 'us-south1'].map((r) => {
      const o = el('option', { value: r, text: r });
      if ((cfg.region || 'us-east4') === r) o.selected = true;
      return o;
    }));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') setActiveProject(inp.value, regSel.value); });

    drawer.appendChild(el('div', { className: 'project-drawer-row' }, [
      el('strong', { style: 'font-size:12px;', text: 'Active GCP Project:' }),
      inp,
      el('span', { style: 'font-size:11.5px;color:var(--text-muted);font-weight:600;', text: 'Default Deploy Region:' }),
      regSel,
      el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Apply Project', onClick: () => setActiveProject(inp.value, regSel.value) }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Close', onClick: () => { PROJECT_DRAWER_OPEN = false; renderProjectHeader(); } })
    ]));
    drawer.appendChild(el('div', {
      style: 'font-size:11px;color:var(--text-muted);margin-top:4px;',
      text: 'Dashboards & Tokenomics query project-wide across global + us; Default Deploy Region applies to Cloud Run & Playbook prompts.'
    }));

    const gcloudConfigs = (STATE && STATE.gcloud && STATE.gcloud.configs) || [];
    const recents = (cfg.recentProjects || []).filter((p) => !gcloudConfigs.some((g) => g.project === p));
    if (gcloudConfigs.length || recents.length) {
      const chips = el('div', { className: 'chip-row' });
      gcloudConfigs.forEach((g) => {
        chips.appendChild(el('button', {
          type: 'button',
          className: 'chip' + (cfg.projectId === g.project ? ' active' : ''),
          text: g.project + ' (' + g.name + ')',
          onClick: () => setActiveProject(g.project, g.region)
        }));
      });
      recents.forEach((pid) => {
        chips.appendChild(el('button', {
          type: 'button',
          className: 'chip' + (cfg.projectId === pid ? ' active' : ''),
          text: pid,
          onClick: () => setActiveProject(pid, cfg.region)
        }));
      });
      drawer.appendChild(el('div', { className: 'project-drawer-row' }, [
        el('span', { style: 'font-size:11.5px;color:var(--text-muted);', text: 'Detected / Recent:' }),
        chips
      ]));
    }
  }

  function buildWhatsNewBanner() {
    const wn = STATE && STATE.whatsNew;
    if (!wn || !wn.id) return null;
    const { autoActive, weekDrops } = resolveAdminMwfCohort(new Date());
    const dismissedId = (STATE && STATE.prefs && STATE.prefs.dismissedWhatsNewId) || '';
    if (!selectedDropDay && (dismissedId === autoActive.id || dismissedId === wn.id)) {
      return el('div', { className: 'whats-new-restore-row' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: "Show What's New (" + autoActive.badge + ')',
          onClick: async () => {
            STATE.prefs = { ...(STATE.prefs || {}), dismissedWhatsNewId: '' };
            render();
            await fetch('/api/prefs/whats-new', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ dismissedWhatsNewId: '' })
            }).catch(() => {});
          }
        })
      ]);
    }

    const active = (selectedDropDay && weekDrops.find((d) => d.daySlot === selectedDropDay)) || autoActive;
    const dayPills = weekDrops.map((drop) =>
      el('button', {
        type: 'button',
        className: 'day-pill' + (active.daySlot === drop.daySlot ? ' active' : ''),
        id: 'btn-admin-drop-' + drop.daySlot.toLowerCase(),
        'data-cta': 'bulletin-day-' + drop.daySlot.toLowerCase(),
        text: drop.daySlot,
        onClick: () => {
          selectedDropDay = drop.daySlot;
          render();
        }
      })
    );

    const actions = [
      el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        id: 'btn-whats-new-cta',
        'data-cta': 'bulletin-primary',
        text: active.ctaLabel,
        onClick: () => {
          if (active.playbookId) {
            CONFIRM_PLAYBOOK_ID = active.playbookId;
            render();
          } else if (active.targetTab || wn.targetTab) {
            switchTab(active.targetTab || wn.targetTab);
          }
        }
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        id: 'btn-dismiss-whats-new',
        'data-cta': 'bulletin-dismiss',
        title: "Dismiss What's New alert until the next scheduled drop",
        text: 'Dismiss \u00D7',
        onClick: async () => {
          selectedDropDay = '';
          STATE.prefs = { ...(STATE.prefs || {}), dismissedWhatsNewId: autoActive.id };
          render();
          await fetch('/api/prefs/whats-new', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dismissedWhatsNewId: autoActive.id })
          }).catch(() => {});
        }
      })
    ];

    return el('div', { className: 'whats-new-banner', id: 'whats-new-banner', role: 'region', 'aria-label': "What's New" }, [
      el('div', { className: 'whats-new-main' }, [
        el('div', { className: 'whats-new-badges' }, [
          el('span', { className: 'whats-new-pill', text: active.pill }),
          el('span', { className: 'badge badge-gold', text: active.badge }),
          el('div', { className: 'day-pills', role: 'group', 'aria-label': 'Enablement drop day' }, dayPills)
        ]),
        el('div', { className: 'whats-new-title', text: active.title }),
        el('p', { className: 'whats-new-text', text: active.summary })
      ]),
      el('div', { className: 'whats-new-actions' }, actions)
    ]);
  }

  function buildConfirmPlaybookDrawer(playbookId) {
    const pbs = (STATE && STATE.playbooks) || [];
    const pb = pbs.find((p) => p.id === playbookId);
    if (!pb) return null;
    const resolvedPrompt = applyProjectContext(pb.prompt);
    return el('div', { className: 'confirm-drawer' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:0;' }, [
        el('strong', { style: 'font-size:12px;', text: 'Review Local Playbook Prompt Before Running: ' + pb.title }),
        el('span', { className: 'badge badge-blue', text: pb.risk })
      ]),
      el('pre', { className: 'pre-code', text: resolvedPrompt }),
      el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;' }, [
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Cancel', onClick: () => { CONFIRM_PLAYBOOK_ID = null; render(); } }),
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Confirm & Send to Chat', onClick: () => { CONFIRM_PLAYBOOK_ID = null; render(); runInAgent(pb.prompt); } })
      ])
    ]);
  }

  function renderAdminHome(root) {
    const wnBanner = buildWhatsNewBanner();
    if (wnBanner) root.appendChild(wnBanner);

    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const tasks = (STATE && STATE.tasks) || [];
    const pbs = (STATE && STATE.playbooks) || [];
    const openTasks = tasks.filter((t) => !t.done);

    root.appendChild(buildFrostedAskPill({ mode: 'home' }));
    const clawyDrawer = buildAdminClawyDrawer();
    if (clawyDrawer) root.appendChild(clawyDrawer);

    root.appendChild(el('div', { className: 'wv-hero-bar' }, [
      el('div', null, [
        el('div', {
          className: 'wv-hero-eyebrow',
          text: openTasks.length + ' open actions \u00B7 ' + pbs.length + ' guardrailed playbooks'
        }),
        el('h2', { className: 'wv-hero-title' }, [
          'Ready to govern ',
          el('span', { className: 'wv-hero-accent', text: 'West Virginia.' })
        ])
      ]),
      el('span', { className: 'wv-count-pill wv-hero-count', text: 'v' + ((STATE && STATE.suite && STATE.suite.version) || '1.7.4') })
    ]));

    // Honest Computed KPI Strip (no static green posture claim before audit)
    const sec = snap.security || {};
    const auditDone = Boolean(snap.auditCompleted);
    const totalViolations = Number(sec.primitiveRoles || 0) + Number(sec.defaultComputeSaServices || 0) + Number(sec.unauthenticatedServices || 0) + Number(sec.userManagedSaKeys || 0);
    const postureVal = !auditDone ? 'Pending Audit' : (totalViolations === 0 ? 'Compliant' : totalViolations + ' Findings');
    const postureNote = !auditDone
      ? 'Click Dashboards -> Refresh Live (GCP REST) or run /admin-iam-drift-audit'
      : (fmtOptNum(sec.primitiveRoles, '0') + ' primitive \u00B7 ' + fmtOptNum(sec.unauthenticatedServices, '0') + ' public \u00B7 ' + (sec.userManagedSaKeys === null || sec.userManagedSaKeys === undefined ? 'SA keys: Deep Audit' : sec.userManagedSaKeys + ' SA keys'));

    root.appendChild(el('section', { className: 'grid-3' }, [
      el('div', { className: 'kpi-card', style: 'cursor:pointer;', onClick: () => { PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN; renderProjectHeader(); } }, [
        el('div', { className: 'kpi-label', text: 'Active GCP Project' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;', text: hasActiveProject() ? cfg.projectId : 'Not Configured' }),
        el('div', { className: 'kpi-note', text: hasActiveProject() ? 'Region: ' + (cfg.region || 'us-east4') + ' · Click to switch' : 'Click topbar dropdown to select' })
      ]),
      el('div', { className: 'kpi-card', style: 'cursor:pointer;', onClick: () => switchTab('security') }, [
        el('div', { className: 'kpi-label', text: 'Security Posture (Computed)' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;color:' + (!auditDone ? 'var(--amber)' : totalViolations === 0 ? 'var(--green)' : 'var(--red)') + ';', text: postureVal }),
        el('div', { className: 'kpi-note', text: postureNote })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Open Admin Actions' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;', text: openTasks.length + ' of ' + tasks.length + ' Open' }),
        el('div', { className: 'kpi-note', text: 'All mutating actions require dry-run & confirm' })
      ])
    ]));

    // Action Queue + Advisories side by side
    const addInp = el('input', { className: 'input', style: 'max-width:260px;', placeholder: 'Add admin action item...' });
    const addTask = async () => {
      const title = addInp.value.trim();
      if (!title) return;
      const res = await fetch('/api/tasks/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, prio: 'P1' }) });
      const out = await res.json();
      if (out.ok) { STATE.tasks = out.tasks; addInp.value = ''; render(); }
    };
    addInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTask(); });

    const taskList = el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, tasks.map((t) => {
      const right = [el('span', { className: t.prio === 'P0' ? 'badge badge-amber' : 'badge badge-blue', text: t.prio || 'P1' })];
      if (t.targetTab) {
        right.push(el('button', { type: 'button', className: 'btn btn-sm', text: t.actionLabel || 'Open', onClick: () => switchTab(t.targetTab) }));
      } else if (t.playbookId) {
        right.push(el('button', { type: 'button', className: 'btn btn-sky btn-sm', text: t.actionLabel || 'Preview & Run', onClick: () => { CONFIRM_PLAYBOOK_ID = t.playbookId; render(); } }));
      }
      return el('div', { className: 'task-row' + (t.done ? ' done' : '') }, [
        el('div', { className: 'task-left' }, [
          el('button', {
            type: 'button',
            className: 'task-check',
            text: t.done ? '\u2713' : '',
            onClick: async () => {
              const res = await fetch('/api/tasks/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id }) });
              const out = await res.json();
              if (out.ok) { STATE.tasks = out.tasks; render(); }
            }
          }),
          el('div', null, [
            el('div', { style: 'font-weight:600;font-size:12.5px;', text: t.title }),
            el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: t.desc || '' })
          ])
        ]),
        el('div', { style: 'display:flex;align-items:center;gap:6px;flex-shrink:0;' }, right)
      ]);
    }));

    const taskCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h2', { className: 'card-title', text: 'What Needs to Get Done' }),
        el('div', { style: 'display:flex;gap:6px;align-items:center;' }, [
          addInp,
          el('button', { type: 'button', className: 'btn btn-sm', text: '+ Add', onClick: addTask })
        ])
      ]),
      taskList
    ]);
    if (CONFIRM_PLAYBOOK_ID) {
      const confirmBox = buildConfirmPlaybookDrawer(CONFIRM_PLAYBOOK_ID);
      if (confirmBox) taskCard.appendChild(confirmBox);
    }

    // Advisories (Display-only remote metadata; buttons map strictly to local allowlisted tabs/playbooks with confirm preview)
    const anns = (STATE && STATE.announcements && STATE.announcements.announcements) || [];
    const annCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Admin Advisories & Releases' }),
          el('p', { className: 'card-sub', text: 'Pinned tag ' + ((STATE && STATE.suite && STATE.suite.releaseTag) || '') + ' · Display-only feed (zero remote prompt execution)' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Sync Tag Feed',
          onClick: async () => {
            const res = await fetch('/api/announcements/sync', { method: 'POST' });
            const out = await res.json();
            if (out.announcements) STATE.announcements = out.announcements;
            render();
            showToast(out.synced ? 'Synced advisories from pinned release tag' : (out.error || 'Using bundled advisories'));
          }
        })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, anns.map((a) => {
        const badgeCls = a.badge === 'ACTION' || a.badge === 'GUARDRAIL' ? 'badge-amber' : a.badge === 'NEW' ? 'badge-green' : 'badge-blue';
        const cta = [];
        if (a.targetTab) {
          cta.push(el('button', { type: 'button', className: 'btn btn-sm', text: 'Open ' + a.targetTab, onClick: () => switchTab(a.targetTab) }));
        } else if (a.playbookId) {
          cta.push(el('button', { type: 'button', className: 'btn btn-sky btn-sm', text: 'Review Local Playbook', onClick: () => { CONFIRM_PLAYBOOK_ID = a.playbookId; render(); } }));
        }
        return el('div', { className: 'task-row' }, [
          el('div', null, [
            el('div', { style: 'display:flex;gap:6px;align-items:center;margin-bottom:3px;flex-wrap:wrap;' }, [
              el('span', { className: 'badge ' + badgeCls, text: a.badge || 'INFO' }),
              el('strong', { style: 'font-size:12.5px;', text: a.title }),
              el('span', { style: 'font-size:11px;color:var(--text-muted);', text: a.date || '' })
            ]),
            el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: a.body })
          ]),
          el('div', { style: 'flex-shrink:0;' }, cta)
        ]);
      }))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [taskCard, annCard]));

    // Local Change-Control Ledger
    const auditTail = (STATE && STATE.auditTail) || [];
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h2', { className: 'card-title', text: 'Local Change-Control Ledger' }),
        el('span', { className: 'badge badge-neutral', text: 'admin_audit_log.md' })
      ]),
      el('pre', { className: 'pre-code', text: auditTail.join('\n') })
    ]));
  }

  function getPlaybookAccent(pb) {
    const id = String((pb && pb.id) || '').toLowerCase();
    if (id.includes('iam') || id.includes('wif') || id.includes('spend-cap') || id.includes('mdm')) return 'red';
    if (id.includes('adoption') || id.includes('model')) return 'blue';
    if (id.includes('update') || id.includes('sharepoint')) return 'green';
    return 'amber';
  }

  function renderPlaybooks(root) {
    const pbs = (STATE && STATE.playbooks) || [];
    const cfg = (STATE && STATE.config) || {};
    const cats = ['All', ...Array.from(new Set(pbs.map((p) => p.category)))];

    const q = SEARCH_QUERY.trim().toLowerCase();
    const filtered = pbs.filter((p) => {
      if (ACTIVE_CAT !== 'All' && p.category !== ACTIVE_CAT) return false;
      if (!q) return true;
      return (p.title + ' ' + p.id + ' /' + p.id + ' ' + p.summary + ' ' + p.category + ' ' + p.risk).toLowerCase().includes(q);
    });

    root.appendChild(el('div', { className: 'wv-hero-bar' }, [
      el('div', null, [
        el('div', {
          className: 'wv-hero-eyebrow',
          text: 'Project-Scoped Governance \u00B7 ' + (hasActiveProject() ? cfg.projectId : 'Dry-Run + Rollback Enabled')
        }),
        el('h2', { className: 'wv-hero-title' }, [
          'WV Admin ',
          el('span', { className: 'wv-hero-accent', text: 'Playbooks.' })
        ])
      ]),
      el('span', { className: 'wv-count-pill wv-hero-count', text: filtered.length + ' of ' + pbs.length + ' playbooks' })
    ]));

    root.appendChild(buildFrostedAskPill({
      mode: 'playbooks',
      countLabel: filtered.length + '/' + pbs.length
    }));
    const clawyDrawer = buildAdminClawyDrawer();
    if (clawyDrawer) root.appendChild(clawyDrawer);
    if (CONFIRM_PLAYBOOK_ID) {
      const confirmBox = buildConfirmPlaybookDrawer(CONFIRM_PLAYBOOK_ID);
      if (confirmBox) root.appendChild(confirmBox);
    }

    const setPlaybookLayout = (mode) => {
      PLAYBOOK_VIEW = mode;
      try {
        if (window.localStorage) window.localStorage.setItem(LAYOUT_STORAGE_KEY, mode);
      } catch {}
      render();
    };

    root.appendChild(el('div', { className: 'pb-controls-row' }, [
      el('div', { className: 'chip-row' }, cats.map((c) => el('button', {
        type: 'button',
        className: 'chip' + (ACTIVE_CAT === c ? ' active' : ''),
        text: c,
        onClick: () => { ACTIVE_CAT = c; render(); }
      }))),
      el('div', { className: 'pb-view-toggle', role: 'group', 'aria-label': 'Playbooks layout' }, [
        el('button', {
          type: 'button',
          className: 'chip' + (PLAYBOOK_VIEW === 'list' ? ' active' : ''),
          'data-cta': 'playbooks-view-list',
          text: 'Detailed List',
          onClick: () => setPlaybookLayout('list')
        }),
        el('button', {
          type: 'button',
          className: 'chip' + (PLAYBOOK_VIEW === 'grid' ? ' active' : ''),
          'data-cta': 'playbooks-view-grid',
          text: '2-Col Grid',
          onClick: () => setPlaybookLayout('grid')
        })
      ])
    ]));

    const UI = window.WVShowcaseUI;
    const gridCls = PLAYBOOK_VIEW === 'list' ? 'wv-cat-list' : 'wv-cat-grid';
    const cardEls = filtered.map((pb, idx) => {
      const accent = getPlaybookAccent(pb);
      const badgeNum = UI && typeof UI.formatCardIndex === 'function'
        ? UI.formatCardIndex(idx + 1, filtered.length)
        : String(idx + 1).padStart(2, '0');
      const previewKind = UI && typeof UI.pickPreviewKind === 'function' ? UI.pickPreviewKind(pb.id) : 'terminal';
      const miniThumb = UI && typeof UI.buildMiniPreview === 'function'
        ? UI.buildMiniPreview(previewKind, accent)
        : null;

      const card = el('article', {
        className: 'wv-cat-card',
        'data-accent': accent,
        'data-playbook': pb.id
      }, [
        el('div', { className: 'wv-cat-meta-row' }, [
          el('span', { className: 'wv-num-badge', text: badgeNum }),
          el('span', { className: 'wv-cat-pill' }, [
            el('span', { className: 'wv-cat-dot', 'aria-hidden': 'true' }),
            pb.category
          ]),
          el('span', { className: 'badge ' + (pb.risk.includes('Dry-Run') ? 'badge-amber' : 'badge-green'), text: pb.risk })
        ]),
        el('div', { className: 'wv-cat-card-main' }, [
          el('div', { className: 'wv-cat-card-copy' }, [
            el('div', { className: 'mono', style: 'color:var(--wv-accent,var(--accent));font-size:11px;margin-bottom:2px;', text: '/' + pb.id }),
            el('div', { className: 'workflow-cmd', text: pb.title }),
            el('p', { className: 'workflow-desc', style: 'color:var(--text-muted);', text: pb.summary })
          ]),
          miniThumb
        ]),
        el('div', { className: 'wv-cat-card-foot' }, [
          el('span', { style: 'font-size:11px;color:var(--text-muted);min-width:0;', text: pb.roles }),
          el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              'data-cta': 'skill-md-' + pb.id,
              text: VIEW_DOC_ID === pb.id ? 'Hide SKILL.md' : 'SKILL.md',
              onClick: async () => {
                if (VIEW_DOC_ID === pb.id) { VIEW_DOC_ID = null; VIEW_DOC_CONTENT = ''; render(); return; }
                const res = await fetch('/api/skill-doc?id=' + encodeURIComponent(pb.id));
                const out = await res.json();
                VIEW_DOC_ID = pb.id;
                VIEW_DOC_CONTENT = out.ok ? out.content : (out.error || 'Unavailable');
                render();
              }
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              'data-cta': 'edit-' + pb.id,
              text: EDIT_CARD_ID === pb.id ? 'Close Edit' : 'Edit Prompt',
              onClick: () => { EDIT_CARD_ID = EDIT_CARD_ID === pb.id ? null : pb.id; render(); }
            }),
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              'data-cta': 'run-' + pb.id,
              text: 'Run \u2192',
              onClick: () => runInAgent(pb.prompt)
            })
          ])
        ])
      ]);

      if (EDIT_CARD_ID === pb.id) {
        const ta = el('textarea', { className: 'textarea', style: 'margin-top:8px;', value: pb.prompt });
        card.appendChild(el('div', { style: 'margin-top:8px;display:flex;flex-direction:column;gap:6px;' }, [
          ta,
          el('div', { style: 'display:flex;gap:6px;justify-content:flex-end;' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              text: 'Reset Default',
              onClick: async () => {
                await fetch('/api/prompts/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pb.id, reset: true }) });
                pb.prompt = pb.defaultPrompt || pb.prompt;
                EDIT_CARD_ID = null;
                render();
                showToast('Reset prompt to default');
              }
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              text: 'Save & Run',
              onClick: async () => {
                const txt = ta.value.trim();
                if (!txt) return;
                await fetch('/api/prompts/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pb.id, prompt: txt }) });
                pb.prompt = txt;
                EDIT_CARD_ID = null;
                render();
                runInAgent(txt);
              }
            })
          ])
        ]));
      }

      if (VIEW_DOC_ID === pb.id) {
        card.appendChild(el('pre', { className: 'pre-code', style: 'margin-top:8px;', text: VIEW_DOC_CONTENT }));
      }
      return card;
    });

    root.appendChild(
      cardEls.length > 0
        ? el('div', { className: gridCls }, cardEls)
        : el('div', { className: 'card', style: 'color:var(--text-muted);', text: 'No admin playbooks match your filter.' })
    );
  }

  function triggerPrint() {
    const actionType = (STATE && STATE.suite && STATE.suite.previewActionType) || 'wv-preview-action';
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: actionType, action: 'print' }, '*');
    }
    try {
      if (typeof window.print === 'function') {
        window.print();
        return;
      }
    } catch {}
    showToast('Use your browser Print / Save as PDF menu');
  }

  function triggerDownloadHtml() {
    const actionType = (STATE && STATE.suite && STATE.suite.previewActionType) || 'wv-preview-action';
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: actionType, action: 'open-or-save' }, '*');
    }
    try {
      const rootEl = document.documentElement;
      const exportDoc = rootEl && typeof rootEl.cloneNode === 'function' ? rootEl.cloneNode(true) : rootEl;
      if (exportDoc && typeof exportDoc.querySelectorAll === 'function') {
        exportDoc.querySelectorAll('script').forEach((sc) => sc.remove());
        exportDoc.querySelectorAll('#toast, .project-drawer, .clawy-drawer, .confirm-drawer').forEach((elNode) => elNode.remove());
      }
      const serialized = '<!doctype html>\n' + new XMLSerializer().serializeToString(exportDoc);
      const blob = new Blob([serialized], { type: 'text/html;charset=utf-8' });
      const a = document.createElement('a');
      const pid = (STATE && STATE.config && STATE.config.projectId) || 'admin-snapshot';
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = 'admin_dashboard_' + pid + '.html';
      if (document.body) {
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Downloaded standalone HTML dashboard');
    } catch {
      showToast('Export blocked in this frame \u2014 open standalone preview in browser');
    }
  }

  const TELEMETRY_LABELS = {
    discoveryEngine: 'Discovery Engine',
    cloudRunAndIam: 'Cloud Run & IAM',
    traceBigQuery: 'Trace -> BQ _AllSpans',
    billing: 'Billing',
    pooledWtu: 'Pooled WTU (ratev2)',
    userCaps: 'User Caps',
  };

  function fmtCompactWtu(n) {
    const num = Number(n) || 0;
    const abs = Math.abs(num);
    if (abs >= 1e9) return (num / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return (num / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return (num / 1e3).toFixed(1) + 'K';
    return Math.round(num).toLocaleString('en-US');
  }

  function fmtCountdownMs(ms) {
    const rem = Math.max(0, Number(ms) || 0);
    if (!rem) return 'imminently';
    const mins = Math.floor(rem / 60000);
    const days = Math.floor(mins / 1440);
    const hrs = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    const parts = [];
    if (days > 0) parts.push(days + 'd');
    if (hrs > 0 || days > 0) parts.push(hrs + 'h');
    parts.push(m + 'm');
    return parts.join(' ');
  }

  function fmtPtTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      }).format(d);
    } catch {
      return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    }
  }

  function buildPooledQuotaCard(pooledQuota, elementId) {
    if (!pooledQuota || (!pooledQuota.available && pooledQuota.status !== 'live')) return null;
    const tiers = Array.isArray(pooledQuota.tiers) ? pooledQuota.tiers : [];
    if (tiers.length === 0) return null;

    const tierRows = tiers.map((t) => {
      const pVal = Math.max(0, Math.min(100, Number(t.utilizationPct) || 0));
      const barCls = pVal >= 85 ? 'red' : (pVal >= 60 ? 'amber' : '');
      const pillCls = pVal >= 85 ? 'badge-red' : (pVal >= 60 ? 'badge-amber' : 'badge-green');
      const resetText = t.windowState === 'active' && t.windowResetAt
        ? 'Floating 7d window resets in ' + fmtCountdownMs(t.msUntilReset) + ' (' + fmtPtTimestamp(t.windowResetAt) + ') \u00B7 Started ' + fmtPtTimestamp(t.windowStartAt)
        : 'Window idle (0 active WTU in current 7d window; floating reset clock starts on first call)';
      return el('div', { style: 'margin-bottom:10px;' }, [
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;' }, [
          el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' }, [
            el('strong', { style: 'font-size:12px;', text: t.tierLabel || t.tierId }),
            el('span', { className: 'badge badge-neutral', text: (t.location || 'global') + ' \u00B7 ' + (t.windowSize || '7d') })
          ]),
          el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
            el('span', {
              className: 'mono',
              style: 'font-size:11.5px;color:var(--text-muted);',
              title: fmtNum(t.netUsage || 0) + ' / ' + fmtNum(t.limit || 0) + ' WTU',
              text: fmtCompactWtu(t.netUsage || 0) + ' / ' + fmtCompactWtu(t.limit || 0) + ' WTU'
            }),
            el('span', { className: 'badge ' + pillCls, text: pVal.toFixed(pVal >= 10 ? 1 : 2) + '% used' })
          ])
        ]),
        el('div', { className: 'bar-track', style: 'margin-bottom:4px;' }, [
          el('div', { className: 'bar-fill ' + barCls, style: 'width:' + Math.max(pVal > 0 ? 1.5 : 0, Math.min(100, pVal)).toFixed(2) + '%;' })
        ]),
        el('div', { style: 'font-size:11px;color:var(--text-muted);', title: t.windowResetAt || '', text: resetText })
      ]);
    });

    return el('section', { className: 'card', id: elementId || 'pooled-quota-panel' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Org Pooled WTU Quota & Floating 7-Day Reset Clock (ratev2)' }),
        el('span', { className: 'badge badge-green', text: 'LIVE \u00B7 ' + Number(pooledQuota.overallUtilizationPct || 0).toFixed(2) + '% pooled' })
      ]),
      el('div', null, tierRows)
    ]);
  }

  function buildUserSpendCapsPrompt() {
    return (
      '/admin-user-spend-caps Guide me step-by-step (read-only discovery first; print dry-run + rollback commands from assets/spend-cap/README.md and PAUSE for explicit confirmation before any mutation) through deploying a server-side cap, applied within minutes, for reseller/channel-billed project <YOUR_PROJECT_ID>. Note: stores the user\'s email and usage totals; never prompts, code or responses. Start with ENFORCEMENT_MODE=monitor, check inference_response logs and jsonPayload.output, list deny policies, and verify roles/iam.denyAdmin.'
    );
  }

  function buildTokenLoggingAndSpendCapsPrompt() {
    return (
      'Guide me step-by-step (strictly read-only inspection first; print exact dry-run + rollback commands and PAUSE for explicit confirmation before any mutation) through the 4-step WV / New-Customer Per-User Token Logging & Spend Cap setup for project <YOUR_PROJECT_ID>: ' +
      '(1) Metadata Logging: Verify Console path Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings -> Metadata logging = Enabled (keep Prompts & responses logging OFF unless formally eDiscovery-approved); note counting rule that cachedContentTokenCount is a subset of promptTokenCount and never added onto input tokens; ' +
      '(2) Route businessaicode.googleapis.com/inference_response to BigQuery (choose Option A or Option B): ' +
      'Option A (_Default bucket Observability Analytics upgrade + link): dry-run `gcloud logging buckets update _Default --location=global --enable-analytics --project=<YOUR_PROJECT_ID>` + `gcloud logging links create default_logs_link --bucket=_Default --location=global --project=<YOUR_PROJECT_ID>`, OR ' +
      'Option B (>30d dedicated FinOps dataset + partitioned sink): dry-run `bq --project_id=<YOUR_PROJECT_ID> mk --dataset ai_token_analytics` + `gcloud logging sinks create ai-token-usage-bq-sink bigquery.googleapis.com/projects/<YOUR_PROJECT_ID>/datasets/ai_token_analytics --log-filter=\'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"\' --use-partitioned-tables --project=<YOUR_PROJECT_ID>` plus rollback delete commands; ' +
      '(3) Link Cloud Trace _AllSpans: inspect trace_link read-only and print dry-run `gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID>` + rollback; ' +
      '(4) Configure Project Monthly Spend Cap OR Reseller Per-User Caps: ' +
      'Option A (Direct Cloud Billing): dry-run enable `billingbudgets.googleapis.com`, explain Console path Gemini Enterprise -> Usage & spend -> Usage -> Project monthly spend limit (Vertex AI services/C7E2-9256-1C43 aiplatform.googleapis.com + optional Cloud Run services/152E-C115-5142 run.googleapis.com) + Single-User Quota Multiplier (1x-10x). ' +
      'Option B (Reseller / Channel-Billed Projects where Cloud Billing per-user spend caps are unavailable): offer /admin-user-spend-caps (log sink -> Pub/Sub -> Cloud Run -> Firestore agy-spend-caps -> security group -> IAM deny policy; a server-side cap, applied within minutes, starting in monitor mode; stores the user\'s email and usage totals; never prompts, code or responses). Finish by instructing me to click Refresh Live (GCP REST) in WV Admin Center.'
    );
  }

  function buildLiveSetupPrompt(focusKey) {
    if (focusKey === 'userCaps') {
      return buildUserSpendCapsPrompt();
    }
    const focusLine = focusKey === 'discoveryEngine'
      ? 'Focus first on Discovery Engine API (discoveryengine.googleapis.com) plus roles/viewer and roles/serviceusage.serviceUsageConsumer read-only (note: roles/discoveryengine.viewer omits seat-license list permissions for licenseConfigs/userLicenses).'
      : focusKey === 'cloudRunAndIam'
        ? 'Focus first on Cloud Run & IAM APIs (run.googleapis.com, cloudresourcemanager.googleapis.com) plus roles/run.viewer, roles/iam.securityReviewer, and roles/serviceusage.serviceUsageConsumer read-only.'
        : focusKey === 'traceBigQuery'
          ? 'Focus first on Trace -> BigQuery _AllSpans linking (bigquery.googleapis.com, logging.googleapis.com, roles/bigquery.jobUser, roles/logging.viewer, roles/serviceusage.serviceUsageConsumer) and print dry-run gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID> plus rollback commands.'
          : focusKey === 'billing'
            ? 'Focus first on Cloud Billing API (cloudbilling.googleapis.com), billingbudgets.googleapis.com, project billing attachment, and roles/billing.viewer + roles/serviceusage.serviceUsageConsumer read-only (and if reseller/channel-billed, offer /admin-user-spend-caps for server-side per-user caps applied within minutes).'
            : focusKey === 'pooledWtu'
              ? 'Focus first on Cloud Monitoring API (monitoring.googleapis.com) and roles/monitoring.viewer (monitoring.timeSeries.list) read-only so Org Pooled WTU (discoveryengine.googleapis.com/quota/ratev2/...) and floating 7-day reset countdowns populate cleanly.'
              : 'Walk me through verifying all 6 live telemetry sources (Discovery Engine, Cloud Run & IAM, Trace _AllSpans, Billing, Pooled WTU ratev2, and optional Firestore User Caps) cleanly.';

    return (
      'Guide me step-by-step to enable 1-click Live Telemetry & Tokenomics for project <YOUR_PROJECT_ID> in WV Admin Center (' + focusLine + '): ' +
      '(1) Verify authentication and network — check active gcloud / ADC session (gcloud auth login; Windows gcloud.cmd paths supported automatically) and trust corporate Root CA (~/.gemini/config/.corp-ca.pem, C:\\ProgramData\\Google\\corp-ca.pem, or NODE_EXTRA_CA_CERTS) plus HTTPS_PROXY if behind TLS inspection. Note: for locked-down Windows laptops where IT does not want gcloud installed locally, the zero-workstation-setup option is deploying the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, zero local gcloud/Python/OAuth setup); ' +
      '(2) Audit read-only IAM roles (require roles/viewer + roles/serviceusage.serviceUsageConsumer — note roles/discoveryengine.viewer omits seat-license list permissions; plus roles/run.viewer, roles/iam.securityReviewer, roles/bigquery.jobUser, roles/logging.viewer, roles/billing.viewer) and required GCP APIs (discoveryengine.googleapis.com, run.googleapis.com, cloudresourcemanager.googleapis.com, bigquery.googleapis.com, logging.googleapis.com, cloudbilling.googleapis.com, billingbudgets.googleapis.com) read-only, printing exact dry-run + rollback commands for any missing role or API; ' +
      '(3) Check Cloud Trace Log Analytics link (`trace_link._AllSpans`), Metadata logging (`Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings -> Metadata logging = Enabled`, Prompts & responses OFF), and BigQuery inference_response routing (`_Default --enable-analytics` or `ai-token-usage-bq-sink`), printing exact dry-run + rollback commands and PAUSING for explicit approval before any mutation; ' +
      '(4) Check Project Monthly Spend Cap (`billingbudgets.googleapis.com` / Vertex AI `aiplatform.googleapis.com` + Single-User 1x-10x multiplier), or for reseller/channel-billed projects offer `/admin-user-spend-caps` (server-side cap, applied within minutes; stores user email and usage totals, never prompts, code or responses), then remind me to click Refresh Live (GCP REST) in WV Admin Center.'
    );
  }

  function renderTelemetrySourcesStrip(snap) {
    const cfg = (STATE && STATE.config) || {};
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'your project');
    const sources = snap && snap.telemetrySources;
    if (snap && snap.sampleData) {
      return el('div', { className: 'notice-box info', style: 'margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;' }, [
        el('div', null, [
          el('strong', { text: 'Sample Baseline Active: ' }),
          el('span', { text: 'Click "Refresh Live (GCP REST)" above to fetch keyless read-only Discovery Engine seats, Cloud Run IAP, IAM primitive roles, Billing, and BigQuery _AllSpans for ' + pidLabel + '. For locked-down Windows laptops where IT does not want gcloud installed locally, the zero-workstation-setup option is deploying the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, zero local gcloud/Python/OAuth setup).' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-sky btn-sm',
          id: 'btn-sample-setup-live-telemetry',
          'data-cta': 'dashboards-sample-setup-live-telemetry',
          text: 'Set Up Live Telemetry \u2192',
          onClick: () => runInAgent(buildLiveSetupPrompt())
        })
      ]);
    }
    if (!sources || typeof sources !== 'object') return null;

    const order = ['discoveryEngine', 'cloudRunAndIam', 'traceBigQuery', 'billing', 'pooledWtu', 'userCaps'];
    const items = order.map((k) => ({ key: k, src: sources[k] })).filter((x) => x.src);
    if (!items.length) return null;

    return el('div', { className: 'telemetry-strip', id: 'telemetry-sources-strip', style: 'margin-top:10px;' }, items.map(({ key, src }) => {
      const lbl = String(src.statusLabel || '');
      const cleanLabel = (src.label && src.label !== key) ? src.label : (TELEMETRY_LABELS[key] || key);
      const isWarn = /not reporting|stale|permission|not configured/i.test(lbl);
      const isMuted = /metering only|mode unknown/i.test(lbl);
      const cls = isWarn ? 'badge-amber' : (isMuted ? 'badge-neutral' : (src.ok ? 'badge-green' : 'badge-neutral'));
      const dotCls = isWarn ? 'warn' : (isMuted ? 'muted' : (src.ok ? 'ok' : 'muted'));
      const pillChildren = [
        el('div', { className: 'telemetry-pill-head' }, [
          el('span', { className: 'telemetry-dot ' + dotCls }),
          el('strong', { style: 'font-size:11.5px;', text: cleanLabel }),
          el('span', { className: 'badge ' + cls, text: lbl || (src.ok ? 'Live' : 'Pending') })
        ]),
        el('div', { className: 'telemetry-pill-detail', text: src.detail || '' })
      ];
      if (!src.ok) {
        pillChildren.push(el('button', {
          type: 'button',
          className: 'btn btn-sky btn-sm',
          id: 'btn-pill-setup-' + key,
          'data-cta': 'telemetry-pill-setup-' + key,
          style: 'margin-top:6px;align-self:flex-start;',
          text: 'Walk Me Through Setup \u2192',
          onClick: () => runInAgent(buildLiveSetupPrompt(key))
        }));
      }
      return el('div', { className: 'telemetry-pill', 'data-source-key': key }, pillChildren);
    }));
  }

  function renderDashboards(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    const winSelect = el('select', {
      id: 'live-window-select',
      className: 'input',
      style: 'width:auto;min-width:108px;padding:4px 8px;font-size:12px;',
      'aria-label': 'Live telemetry time window',
      value: String(LIVE_WINDOW_DAYS),
      onChange: (e) => {
        const nextDays = Number(e.target.value) || 30;
        LIVE_WINDOW_DAYS = nextDays;
        if (!snap.sampleData && hasActiveProject()) {
          refreshLiveDashboards(nextDays);
        }
      }
    }, [
      el('option', { value: '7', text: 'Last 7d' }),
      el('option', { value: '30', text: 'Last 30d' }),
      el('option', { value: '90', text: 'Last 90d' })
    ]);
    winSelect.value = String(LIVE_WINDOW_DAYS);

    const liveBtnAttrs = {
      id: 'btn-refresh-live',
      type: 'button',
      className: 'btn btn-primary btn-sm',
      'data-cta': 'dashboards-refresh-live',
      text: LIVE_REFRESHING ? 'Refreshing Live...' : 'Refresh Live (GCP REST)',
      onClick: () => refreshLiveDashboards()
    };
    if (LIVE_REFRESHING) liveBtnAttrs.disabled = true;

    const subtitleText = snap.sampleData
      ? 'Labeled Sample Baseline \u2014 click Refresh Live (GCP REST) or Import JSON \u00B7 Region: ' + (cfg.region || snap.region || 'us-east4')
      : 'Live GCP REST Snapshot (' + (snap.checkedAt || snap.generatedAt || 'now') + ') \u00B7 ' + (snap.timeRange || ('Last ' + (snap.windowDays || LIVE_WINDOW_DAYS) + 'd')) + ' \u00B7 Region: ' + (cfg.region || snap.region || 'us-east4');

    // Top Project-Scoped Dashboards Bar
    const toolbarCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:10px;' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Project Analytics & Dashboards \u00B7 ' + pidLabel }),
          el('p', { className: 'card-sub', text: subtitleText })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          winSelect,
          el('button', liveBtnAttrs),
          el('button', { id: 'btn-corp-ca-help', type: 'button', className: 'btn btn-sm', text: CORP_CA_HELP_OPEN ? 'Close Corp CA / Network' : 'Corp CA & Proxy Info', onClick: () => { CORP_CA_HELP_OPEN = !CORP_CA_HELP_OPEN; render(); } }),
          el('button', { id: 'btn-setup-live-telemetry', type: 'button', className: 'btn btn-sky btn-sm', 'data-cta': 'dashboards-setup-live-telemetry', text: 'Set Up Live Telemetry \u2192', onClick: () => runInAgent(buildLiveSetupPrompt()) }),
          el('button', { id: 'btn-deploy-browser-dashboard', type: 'button', className: 'btn btn-sm', 'data-cta': 'dashboards-deploy-browser-app', text: 'Deploy Browser Dashboard \u2192', onClick: () => runInAgent('/admin-deploy-dashboards Run read-only discovery for project <YOUR_PROJECT_ID> (region <YOUR_REGION>) and print the dry-run Cloud Run + IAP deployment plan and rollback commands from assets/admin-dashboards/README.md (do NOT execute mutations until I confirm).') }),
          el('button', { id: 'btn-import-json', type: 'button', className: 'btn btn-sm', text: IMPORT_OPEN ? 'Close Import' : 'Import JSON', onClick: () => { IMPORT_OPEN = !IMPORT_OPEN; render(); } }),
          el('button', { id: 'btn-deep-audit', type: 'button', className: 'btn btn-sky btn-sm', text: 'Deep Audit via Agent \u2192', onClick: () => runInAgent('/admin-adoption-dashboard Collect deep read-only adoption, Cloud Billing export, Org Policies, SA keys, and SharePoint ACL telemetry for project <YOUR_PROJECT_ID> and write the verified JSON snapshot directly to ~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json.') }),
          el('button', { id: 'printViewBtn', type: 'button', className: 'btn btn-sm', text: 'Print / Save as PDF', onClick: triggerPrint }),
          el('button', { id: 'downloadHtmlBtn', type: 'button', className: 'btn btn-sm', text: 'Open / Download HTML \u2197', onClick: triggerDownloadHtml })
        ])
      ]),
      el('div', { className: 'subtabs', role: 'tablist' }, [
        { id: 'adoption', label: 'Adoption & Rollout' },
        { id: 'devtools', label: 'Developer Tools & Metrics' },
        { id: 'spend', label: 'Usage & Spend' },
        { id: 'users', label: 'Managed Users' },
        { id: 'datastores', label: 'Data Stores' }
      ].map((st) => el('button', {
        type: 'button',
        className: 'subtab-btn' + (ACTIVE_DASH_SUBTAB === st.id ? ' active' : ''),
        text: st.label,
        onClick: () => { ACTIVE_DASH_SUBTAB = st.id; render(); }
      })))
    ]);

    if (LIVE_ERROR) {
      const errBtns = [];
      if (LIVE_ERROR_KIND === 'tls_cert_error') {
        errBtns.push(el('button', {
          type: 'button',
          id: 'btn-error-ca-setup',
          className: 'btn btn-sky btn-sm',
          text: 'View Corp CA Paths',
          onClick: () => { CORP_CA_HELP_OPEN = true; render(); }
        }));
      }
      errBtns.push(el('button', { type: 'button', id: 'btn-error-setup-live-telemetry', className: 'btn btn-sky btn-sm', 'data-cta': 'dashboards-error-setup-live-telemetry', text: 'Set Up Live Telemetry \u2192', onClick: () => runInAgent(buildLiveSetupPrompt()) }));
      errBtns.push(el('button', { type: 'button', id: 'btn-error-deploy-browser-dashboard', className: 'btn btn-sm', 'data-cta': 'dashboards-error-deploy-browser-app', text: 'Deploy Browser Dashboard \u2192', onClick: () => runInAgent('/admin-deploy-dashboards Run read-only discovery for project <YOUR_PROJECT_ID> (region <YOUR_REGION>) and print the dry-run Cloud Run + IAP deployment plan and rollback commands from assets/admin-dashboards/README.md (do NOT execute mutations until I confirm).') }));
      errBtns.push(el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Dismiss', onClick: () => { LIVE_ERROR = ''; LIVE_ERROR_KIND = ''; render(); } }));
      toolbarCard.appendChild(el('div', { className: 'notice-box', id: 'live-error-banner', style: 'margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;' }, [
        el('div', null, [
          el('div', { text: 'Live GCP REST Error: ' + LIVE_ERROR }),
          el('div', { className: 'card-sub', style: 'margin-top:4px;', text: 'Zero-workstation-setup option: For locked-down Windows laptops where IT does not want gcloud installed locally, deploy the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, zero local gcloud/Python/OAuth setup).' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, errBtns)
      ]));
    }

    if (CORP_CA_HELP_OPEN) {
      toolbarCard.appendChild(buildCorpCaHelpDrawer());
    }

    const telemetryStrip = renderTelemetrySourcesStrip(snap);
    if (telemetryStrip) toolbarCard.appendChild(telemetryStrip);

    if (IMPORT_OPEN) {
      const ta = el('textarea', { className: 'textarea', style: 'margin-top:10px;', placeholder: 'Paste read-only metrics JSON snapshot for project ' + pidLabel + '...' });
      toolbarCard.appendChild(el('div', { style: 'margin-top:8px;display:flex;flex-direction:column;gap:8px;' }, [
        ta,
        el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: 'Save Snapshot for ' + pidLabel,
            onClick: async () => {
              let parsed;
              try { parsed = JSON.parse(ta.value.trim()); } catch { showToast('Invalid JSON syntax'); return; }
              const res = await fetch('/api/snapshots/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ projectId: cfg.projectId, snapshot: parsed })
              });
              const out = await res.json();
              if (!out.ok) { showToast(out.error || 'Import failed'); return; }
              STATE.snapshot = out.snapshot;
              IMPORT_OPEN = false;
              syncSimFromSnapshot();
              render();
              showToast('Imported live snapshot for ' + cfg.projectId);
            }
          })
        ])
      ]));
    }
    root.appendChild(toolbarCard);

    if (ACTIVE_DASH_SUBTAB === 'adoption') renderDashAdoption(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'devtools') renderDashDevTools(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'spend') renderDashUsageSpend(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'users') renderDashManagedUsers(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'datastores') renderDashDataStores(root, snap);
  }

  function renderDashAdoption(root, snap) {
    const f = snap.funnel || { provisioned: 0, active: 0, mau: 0 };
    const z = snap.zones || { zone1LocalPreviews: 0, zone2InternalApps: 0, zone3StagingGraduates: 0 };
    const provNum = typeof f.provisioned === 'number' ? f.provisioned : 0;
    const actNum = typeof f.active === 'number' ? f.active : 0;
    const mauNum = typeof f.mau === 'number' ? f.mau : 0;
    const actPct = pct(actNum, provNum);
    const mauProvPct = pct(mauNum, provNum);
    const mauActPct = pct(mauNum, actNum);
    const z1Text = z.zone1LocalPreviews === null || z.zone1LocalPreviews === undefined ? 'Deep Audit' : fmtNum(z.zone1LocalPreviews);
    const z3Text = z.zone3StagingGraduates === null || z.zone3StagingGraduates === undefined ? 'Deep Audit' : fmtNum(z.zone3StagingGraduates);

    root.appendChild(el('section', { className: 'grid-4' }, [
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Provisioned Seats' }),
        el('div', { className: 'kpi-val', text: fmtOptNum(f.provisioned, 'Not Configured') }),
        el('div', { className: 'kpi-note', text: f.provisioned === null ? 'Discovery Engine disabled' : 'Licensed agency baseline' })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Assigned / Active Seats' }),
        el('div', { className: 'kpi-val', text: fmtOptNum(f.active, 'Not Configured') }),
        el('div', { className: 'kpi-note', text: f.provisioned ? (actPct.toFixed(1) + '% of provisioned') : 'No license assignments yet' })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Active Users (Window)' }),
        el('div', { className: 'kpi-val ge-green', style: 'font-size:22px;', text: fmtOptNum(f.mau, '0') }),
        el('div', { className: 'kpi-note', text: actNum > 0 ? (mauActPct.toFixed(1) + '% stickiness (MAU / Active)') : 'Measured from userLicenses.lastLoginTime' })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Cloud Run Services' }),
        el('div', { className: 'kpi-val', text: fmtOptNum(z.zone2InternalApps, '0') }),
        el('div', { className: 'kpi-note', text: z1Text + ' Zone 1 previews \u00B7 ' + z3Text + ' Zone 3 graduates' })
      ])
    ]));

    // Zero-Clipping Horizontal Track Activation Funnel (Labels & Badges Outside Bars)
    const stages = [
      { name: 'Provisioned Seats', countText: fmtOptNum(f.provisioned, 'N/A'), barPct: provNum > 0 ? 100 : 0, cls: 'navy', badge: provNum > 0 ? '100.0% Baseline' : 'Not Configured', bCls: provNum > 0 ? 'badge-blue' : 'badge-neutral' },
      { name: 'Assigned / Active Seats', countText: fmtOptNum(f.active, 'N/A'), barPct: actPct, cls: '', badge: provNum > 0 ? (actPct.toFixed(1) + '% of Provisioned') : 'N/A', bCls: actPct < 20 && provNum > 0 ? 'badge-amber' : 'badge-blue' },
      { name: 'Active Users (MAU)', countText: fmtOptNum(f.mau, '0'), barPct: provNum > 0 ? mauProvPct : actNum > 0 ? mauActPct : 0, cls: 'teal', badge: provNum > 0 ? (mauProvPct.toFixed(1) + '% Prov. | ' + mauActPct.toFixed(1) + '% of Active') : 'Live Window', bCls: mauActPct >= 75 ? 'badge-green' : 'badge-amber' }
    ];

    const cohorts = (snap.managedUsers && snap.managedUsers.cohorts) || [];
    const blockers = cohorts.filter((c) => c.provisioned > 1000 && pct(c.active, c.provisioned) < 10);

    const funnelCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Activation Funnel Conversion (Zero-Clipping)' }),
        el('span', { className: 'badge badge-green', text: actNum > 0 ? ('MAU / Active: ' + mauActPct.toFixed(1) + '%') : 'Live Discovery Engine' })
      ]),
      el('div', { className: 'bar-list' }, stages.map((st) => el('div', { className: 'bar-row' }, [
        el('div', { className: 'bar-meta' }, [
          el('span', { className: 'bar-label', text: st.name }),
          el('div', { className: 'bar-right' }, [
            el('strong', { text: st.countText }),
            el('span', { className: 'badge ' + st.bCls, text: st.badge })
          ])
        ]),
        el('div', { className: 'bar-track' }, [
          el('div', { className: 'bar-fill ' + st.cls, style: 'width:' + st.barPct.toFixed(1) + '%;' })
        ])
      ])))
    ]);

    if (blockers.length) {
      funnelCard.appendChild(el('div', {
        className: 'notice-box',
        style: 'margin-top:12px;',
        text: 'Activation Blocker (>1,000 seats & <10% active): ' + blockers.map((b) => b.department + ' (' + pct(b.active, b.provisioned).toFixed(1) + '% of ' + fmtNum(b.provisioned) + ')').join(' \u00B7 ')
      }));
    }

    const z1Num = Number(z.zone1LocalPreviews || 0);
    const z2Num = Number(z.zone2InternalApps || 0);
    const z3Num = Number(z.zone3StagingGraduates || 0);
    const zoneCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Three-Zone Portfolio Progression' }),
        el('span', { className: 'badge badge-blue', text: 'Governance Ladder' })
      ]),
      el('div', { className: 'bar-list' }, [
        { label: 'Zone 1: Local Interactive Previews', valText: z1Text, val: z1Num, max: Math.max(1, z1Num), cls: '', note: z.zone1LocalPreviews === null ? 'Agent Deep Audit' : 'Stage 1 Desktop' },
        { label: 'Zone 2: Cloud Run Micro-Apps', valText: fmtOptNum(z.zone2InternalApps, '0'), val: z2Num, max: Math.max(1, z2Num * 1.2), cls: 'teal', note: 'Live Cloud Run API' },
        { label: 'Zone 3: Staging+ Production Graduates', valText: z3Text, val: z3Num, max: Math.max(1, z2Num, 1), cls: 'gold', note: z.zone3StagingGraduates === null ? 'Agent Deep Audit' : 'Hardened / SI' }
      ].map((r) => el('div', { className: 'bar-row' }, [
        el('div', { className: 'bar-meta' }, [
          el('span', { className: 'bar-label', text: r.label }),
          el('div', { className: 'bar-right' }, [
            el('strong', { text: r.valText }),
            el('span', { className: 'badge badge-neutral', text: r.note })
          ])
        ]),
        el('div', { className: 'bar-track' }, [
          el('div', { className: 'bar-fill ' + r.cls, style: 'width:' + (r.val > 0 ? Math.max(6, pct(r.val, r.max)) : 4).toFixed(1) + '%;' })
        ])
      ])))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [funnelCard, zoneCard]));
  }

  function renderDashDevTools(root, snap) {
    const dt = snap.devTools || {};
    const acceptRate = pct(dt.dailyToolCallsAccepted || 0, dt.dailyToolCalls || 1);
    const traceSrc = snap.telemetrySources && snap.telemetrySources.traceBigQuery;

    if (!snap.sampleData && dt.available === false) {
      root.appendChild(el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Cloud Trace -> BigQuery _AllSpans Not Configured' }),
            el('p', { className: 'card-sub', text: (traceSrc && traceSrc.detail) || 'No _AllSpans Log Analytics dataset was found in this project. WV Admin Center never shows fabricated telemetry zeros.' })
          ]),
          el('span', { className: 'badge badge-amber', text: (traceSrc && traceSrc.statusLabel) || 'Not Configured' })
        ]),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: 'Set Up _AllSpans Sink (Dry-Run) \u2192',
            onClick: () => runInAgent('/admin-model-lifecycle Check Cloud Trace Log Analytics linking for project <YOUR_PROJECT_ID> and print exact dry-run gcloud commands to enable trace_link._AllSpans (pause before mutating).')
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Deep Audit via Agent \u2192',
            onClick: () => runInAgent('/admin-adoption-dashboard Run deep developer & agent metrics collection for project <YOUR_PROJECT_ID> and write the snapshot to ~/.gemini/antigravity/plugin_data/wv-admin/snapshots/<YOUR_PROJECT_ID>.json.')
          })
        ])
      ]));
      return;
    }

    if (!snap.sampleData && dt.available) {
      const spanSeries = Array.isArray(dt.apiCallsSeries) && dt.apiCallsSeries.length ? dt.apiCallsSeries : [Number(dt.totalOtelSpans || 0)];
      const llmSeries = Array.isArray(dt.toolCallsSeries) && dt.toolCallsSeries.length ? dt.toolCallsSeries : [Number(dt.llmSpans || 0)];
      const toolSeries = Array.isArray(dt.toolAcceptedSeries) && dt.toolAcceptedSeries.length ? dt.toolAcceptedSeries : [Number(dt.toolSpans || 0)];

      root.appendChild(el('section', { className: 'grid-4' }, [
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Total OTel Spans (' + (snap.windowDays || LIVE_WINDOW_DAYS) + 'd)' }),
          el('div', { className: 'kpi-val ge-green', text: fmtNum(dt.totalOtelSpans) }),
          el('div', { className: 'kpi-note', text: 'Source: ' + (dt.bqTable || ((dt.datasetId || 'trace_link') + '._AllSpans')) })
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'LLM generate_content Spans' }),
          el('div', { className: 'kpi-val', text: fmtNum(dt.llmSpans) }),
          el('div', { className: 'kpi-note', text: fmtNum(dt.agentSpans) + ' agent invokes \u00B7 ' + pct(Number(dt.llmSpans || 0), Math.max(1, Number(dt.totalOtelSpans || 1))).toFixed(1) + '% of spans' })
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Tool / Connector / MCP Spans' }),
          el('div', { className: 'kpi-val', text: fmtNum(Number(dt.toolSpans || 0) + Number(dt.connectorSpans || 0) + Number(dt.mcpSpans || 0)) }),
          el('div', { className: 'kpi-note', text: fmtNum(dt.toolSpans) + ' tool \u00B7 ' + fmtNum(dt.connectorSpans) + ' conn \u00B7 ' + fmtNum(dt.mcpSpans) + ' mcp' })
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Licensed Active Users' }),
          el('div', { className: 'kpi-val ge-green', text: fmtOptNum(dt.mau, 'N/A') }),
          el('div', { className: 'kpi-note', text: '30d Active: ' + fmtOptNum(dt.dau, 'N/A') + ' (Discovery Engine)' })
        ])
      ]));

      root.appendChild(el('section', { className: 'grid-3' }, [
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
            el('h3', { className: 'card-title', text: 'Daily OTel Spans' }),
            el('span', { className: 'badge badge-green', text: 'BigQuery Live' })
          ]),
          buildLineChart(spanSeries, { legend: 'All Spans (' + spanSeries.length + 'd)', color: '#1a73e8' })
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
            el('h3', { className: 'card-title', text: 'Daily LLM Spans' }),
            el('span', { className: 'badge badge-blue', text: fmtNum(dt.llmSpans) + ' total' })
          ]),
          buildLineChart(llmSeries, { legend: 'LLM generate_content', color: '#0f766e' })
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
            el('h3', { className: 'card-title', text: 'Daily Tool Spans' }),
            el('span', { className: 'badge badge-green', text: fmtNum(dt.toolSpans) + ' total' })
          ]),
          buildLineChart(toolSeries, { legend: 'Tool Invocations', color: '#137333' })
        ])
      ]));

      root.appendChild(el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Top Traced Operations (_AllSpans)' }),
          el('span', { className: 'badge badge-blue', text: dt.bqTable || ((dt.datasetId || 'trace_link') + '._AllSpans') })
        ]),
        (dt.topSkills && dt.topSkills.length)
          ? el('div', { className: 'bar-list' }, dt.topSkills.map((sk) => el('div', { className: 'bar-row' }, [
              el('div', { className: 'bar-meta' }, [
                el('span', { className: 'mono', style: 'font-weight:600;', text: sk.name }),
                el('span', { className: 'bar-right', text: fmtNum(sk.calls) + ' spans' })
              ]),
              el('div', { className: 'bar-track' }, [
                el('div', { className: 'bar-fill', style: 'width:' + Math.max(4, sk.pct || 0) + '%;' })
              ])
            ])))
          : el('p', { className: 'card-sub', text: 'No span names recorded in this time window.' })
      ]));
      return;
    }

    // Baseline Sample View
    root.appendChild(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;' }, [
      el('strong', { style: 'font-size:13px;', text: 'Active Users (Adoption) \u2014 Gemini Enterprise & Antigravity' }),
      el('div', { className: 'chip-row' }, ['1d', '7d', '30d'].map((r) => el('button', {
        type: 'button',
        className: 'chip' + (TIME_RANGE === r ? ' active' : ''),
        text: 'Last ' + r + ' (PT)',
        onClick: () => { TIME_RANGE = r; render(); }
      })))
    ]));

    root.appendChild(el('section', { className: 'grid-4' }, [
      { label: 'Hourly active users (avg)', val: dt.hau, series: dt.hauSeries, legend: 'Hourly Active Users' },
      { label: 'Daily active users (avg)', val: dt.dau, series: dt.dauSeries, legend: 'Daily Active Users' },
      { label: 'Weekly active users (avg)', val: dt.wau, series: dt.wauSeries, legend: 'Weekly Active Users' },
      { label: 'Monthly active users (avg)', val: dt.mau, series: dt.mauSeries, legend: 'Monthly Active Users' }
    ].map((c) => el('div', { className: 'card' }, [
      el('div', { className: 'kpi-label', text: c.label }),
      el('div', { className: 'kpi-val ge-green', text: fmtNum(c.val) }),
      buildLineChart(c.series, { legend: c.legend, color: '#1a73e8' })
    ]))));

    root.appendChild(el('section', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'kpi-label', text: 'Total tokens (sum)' }),
        el('div', { className: 'kpi-val ge-green', text: dt.totalTokensSum || '0' }),
        buildLineChart(dt.dailyTokensSeries, { legend: 'Daily Token Usage (M)', suffix: 'M', color: '#1a73e8' }),
        el('div', { style: 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge badge-green', text: 'Cached: ' + ((dt.tokensByType && dt.tokensByType.cachedPct) || 0) + '%' }),
          el('span', { className: 'badge badge-blue', text: 'Input: ' + ((dt.tokensByType && dt.tokensByType.inputPct) || 0) + '%' }),
          el('span', { className: 'badge badge-neutral', text: 'Output: ' + ((dt.tokensByType && dt.tokensByType.outputPct) || 0) + '%' })
        ])
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'kpi-label', text: 'Context cache hit rate (average)' }),
        el('div', { className: 'kpi-val ge-green', text: (dt.contextCacheHitPct || 0) + '%' }),
        buildLineChart(dt.cacheHitSeries, { legend: 'Daily Context Cache Hit Rate (%)', min: 50, max: 100, suffix: '%', color: '#137333' }),
        el('div', { style: 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge badge-blue', text: 'Pooled Quota: ' + ((dt.tokensByQuota && dt.tokensByQuota.pooledPct) || 0) + '%' }),
          el('span', { className: 'badge badge-amber', text: 'PayGo Overflow: ' + ((dt.tokensByQuota && dt.tokensByQuota.paygoPct) || 0) + '%' })
        ])
      ])
    ]));

    root.appendChild(el('section', { className: 'grid-3' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily API Calls' }),
          el('span', { className: 'badge badge-blue', text: fmtNum(dt.dailyApiCalls) + ' / day' })
        ]),
        buildLineChart(dt.apiCallsSeries, { legend: 'Total Calls', color: '#1a73e8' })
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily Tool Calls' }),
          el('span', { className: 'badge badge-blue', text: fmtNum(dt.dailyToolCalls) + ' / day' })
        ]),
        buildLineChart(dt.toolCallsSeries, { legend: 'Tool Calls Count', color: '#0f766e' })
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily Tool Calls Accepted' }),
          el('span', { className: 'badge badge-green', text: acceptRate.toFixed(1) + '% accepted' })
        ]),
        buildLineChart(dt.toolAcceptedSeries, { legend: 'Tool Calls Accepted Count', color: '#137333' })
      ])
    ]));

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Top Antigravity Skills & Slash Commands Invoked' }),
        el('span', { className: 'badge badge-neutral', text: 'Project Scope' })
      ]),
      el('div', { className: 'bar-list' }, (dt.topSkills || []).map((sk) => el('div', { className: 'bar-row' }, [
        el('div', { className: 'bar-meta' }, [
          el('span', { className: 'mono', style: 'font-weight:600;', text: sk.name }),
          el('span', { className: 'bar-right', text: fmtNum(sk.calls) + ' invocations' })
        ]),
        el('div', { className: 'bar-track' }, [
          el('div', { className: 'bar-fill', style: 'width:' + Math.max(4, sk.pct) + '%;' })
        ])
      ])))
    ]));
  }

  function renderDashUsageSpend(root, snap) {
    const us = snap.usageSpend || {};
    root.appendChild(el('div', { className: 'notice-box info' }, [
      el('strong', { text: 'Pooled Quotas & Billing (Location: ' + (us.location || 'us') + '): ' }),
      el('span', { text: us.dailyResetNote || 'Quotas are pooled per subscription tier and shared by all users in this project.' })
    ]));

    const pooledCard = buildPooledQuotaCard(snap && snap.tokenomics && snap.tokenomics.pooledQuota, 'dash-pooled-quota-panel');
    if (pooledCard) root.appendChild(pooledCard);

    const pooledLayers = us.pooledLayers || [];
    const layersCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Usage & Pooled Quota Utilization by Layer' }),
        el('span', { className: 'badge badge-blue', text: 'Gemini Enterprise + Coding Tools' })
      ]),
      pooledLayers.length
        ? el('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, pooledLayers.map((grp) => el('div', null, [
            el('div', { style: 'font-weight:700;font-size:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.03em;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid var(--border);', text: grp.layer }),
            el('div', { className: 'bar-list' }, (grp.items || []).map((item) => {
              const p = pct(item.used, item.limit);
              const usedStr = item.isCurrency ? (fmtUsd(item.used) + ' of ' + fmtUsd(item.limit) + ' / week') : (fmtNum(item.used) + ' of ' + fmtNum(item.limit) + ' ' + item.unit);
              return el('div', { className: 'bar-row' }, [
                el('div', { className: 'bar-meta' }, [
                  el('span', { className: 'bar-label', text: item.name }),
                  el('div', { className: 'bar-right' }, [
                    el('span', { style: 'color:var(--text-muted);', text: usedStr }),
                    el('span', { className: 'badge ' + (p > 80 ? 'badge-amber' : 'badge-blue'), text: p.toFixed(0) + '%' })
                  ])
                ]),
                el('div', { className: 'bar-track' }, [
                  el('div', { className: 'bar-fill ' + (p > 80 ? 'amber' : ''), style: 'width:' + p.toFixed(1) + '%;' })
                ])
              ]);
            }))
          ])))
        : el('p', { className: 'card-sub', text: 'Live REST verified Cloud Billing attachment. Run "Deep Audit via Agent ->" for per-layer daily pooled quota breakdown.' })
    ]);
    root.appendChild(layersCard);

    const mtdAvail = typeof us.mtdSpendUsd === 'number';
    const budgetPct = mtdAvail ? pct(us.mtdSpendUsd, us.monthlyBudgetFloorUsd || 1) : 0;
    const spendBadgeText = mtdAvail
      ? (fmtUsd(us.mtdSpendUsd) + ' / ' + fmtOptUsd(us.monthlyBudgetFloorUsd, 'N/A') + ' MTD (' + budgetPct.toFixed(0) + '%)')
      : (us.billingEnabled ? 'Billing Linked \u00B7 Run Deep Audit for MTD' : 'Billing Disabled / Not Linked');

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Zone 2 Ring-Fenced Cloud Floor & Billing Status' }),
        el('span', { className: 'badge ' + (mtdAvail ? (budgetPct > 85 ? 'badge-amber' : 'badge-green') : (us.billingEnabled ? 'badge-blue' : 'badge-amber')), text: spendBadgeText })
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [el('th', { text: 'Service / Layer' }), el('th', { text: 'MTD Spend / Status' }), el('th', { text: 'Notes' })])]),
          el('tbody', null, (us.byService || []).map((s) => el('tr', null, [
            el('td', { style: 'font-weight:600;', text: s.service }),
            el('td', { className: 'mono', text: s.statusText ? s.statusText : fmtOptUsd(s.costUsd, 'Pending Export') }),
            el('td', { style: 'color:var(--text-muted);', text: s.note })
          ])))
        ])
      ])
    ]));
  }

  function renderDashManagedUsers(root, snap) {
    const mu = snap.managedUsers || {};
    const subs = mu.subscriptions || [];

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Gemini Enterprise Licenses' }),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge ' + (mu.autoAssignLicenses ? 'badge-green' : 'badge-neutral'), text: 'Auto-assign: ' + (mu.autoAssignLicenses ? 'ON' + (mu.autoAssignSubId ? ' (' + mu.autoAssignSubId + ')' : '') : 'OFF / Check Console') }),
          el('span', { className: 'badge ' + (mu.autoUpdateExpired ? 'badge-blue' : 'badge-neutral'), text: 'Auto-update expired: ' + (mu.autoUpdateExpired ? 'ON' : 'OFF') })
        ])
      ]),
      subs.length
        ? el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [el('tr', null, [
                el('th', { text: 'Subscription ID' }), el('th', { text: 'Status' }), el('th', { text: 'Tier' }),
                el('th', { text: 'Total' }), el('th', { text: 'Assigned' }), el('th', { text: 'Term Start' }), el('th', { text: 'Renewal' })
              ])]),
              el('tbody', null, subs.map((s) => el('tr', null, [
                el('td', { className: 'mono', text: s.id }),
                el('td', null, [el('span', { className: 'badge ' + (s.status === 'Active' ? 'badge-green' : 'badge-neutral'), text: s.status })]),
                el('td', { text: s.tier }),
                el('td', { text: fmtNum(s.total) }),
                el('td', { text: s.assigned === null || s.assigned === undefined ? 'See Roster' : fmtNum(s.assigned) }),
                el('td', { text: s.start }),
                el('td', { style: 'color:var(--text-muted);', text: s.renewal })
              ])))
            ])
          ])
        : el('p', { className: 'card-sub', text: 'No Discovery Engine licenseConfigs found in this project.' })
    ]));

    const users = (mu.users || []).filter((u) => {
      const stStr = String(u.state || u.assignmentState || '').toLowerCase();
      if (USER_STATE_FILTER !== 'all' && stStr.indexOf(USER_STATE_FILTER) < 0) return false;
      if (!USER_FILTER.trim()) return true;
      return ([u.email, u.principal, u.license, u.state, u.assignmentState].filter(Boolean).join(' ')).toLowerCase().includes(USER_FILTER.trim().toLowerCase());
    });

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Licensed Users & Activity (' + (mu.users || []).length + ')' }),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          el('input', {
            id: 'user-filter-input',
            className: 'input',
            style: 'max-width:210px;',
            placeholder: 'Filter email or license...',
            value: USER_FILTER,
            onInput: (e) => { USER_FILTER = e.target.value || ''; render(); }
          }),
          ...['all', 'active', 'dormant'].map((st) => el('button', {
            type: 'button',
            className: 'chip' + (USER_STATE_FILTER === st ? ' active' : ''),
            text: st === 'all' ? 'All' : st === 'active' ? 'Active' : 'Dormant >30d',
            onClick: () => { USER_STATE_FILTER = st; render(); }
          }))
        ])
      ]),
      users.length
        ? el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [el('tr', null, [
                el('th', { text: 'Email / Principal' }), el('th', { text: 'License' }),
                el('th', { text: 'Date Assigned' }), el('th', { text: 'Last Used' }), el('th', { text: 'Status' })
              ])]),
              el('tbody', null, users.map((u) => {
                const stText = u.state || u.assignmentState || 'Unknown';
                return el('tr', null, [
                  el('td', { className: 'mono', text: u.email || u.principal || '-' }),
                  el('td', { text: u.license || '-' }),
                  el('td', { text: u.assigned || '-' }),
                  el('td', { text: u.lastUsed || 'Never' }),
                  el('td', null, [el('span', { className: 'badge ' + (stText === 'Active' ? 'badge-green' : 'badge-amber'), text: stText })])
                ]);
              }))
            ])
          ])
        : el('p', { className: 'card-sub', text: 'No matching licensed users found.' })
    ]));
  }

  function renderDashDataStores(root, snap) {
    const stores = snap.dataStores || [];
    const engines = snap.discoveryEngines || [];
    const subtitleText = snap.sampleData
      ? 'Labeled Sample Baseline \u2014 click Refresh Live (GCP REST) or Import JSON \u00B7 Default Deploy Region: ' + ((STATE && STATE.config && STATE.config.region) || snap.region || 'us-east4')
      : null;
    void subtitleText;

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Connected Data Stores & Grounding Connectors (' + stores.length + ')' }),
          el('p', { className: 'card-sub', text: 'Audits SharePoint nested SPWeb subsites, Sites.Selected Read-first permissions, SDP protection, and WIF ACL sync across locations/global and locations/us.' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-sky btn-sm',
          text: 'Run SharePoint Pre-Flight \u2192',
          onClick: () => runInAgent('/admin-sharepoint-preflight Generate the 5-section read-only Windows PowerShell Day-0 SharePoint Data Ingestion pre-flight script for project <YOUR_PROJECT_ID>.')
        })
      ]),
      stores.length
        ? el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [el('tr', null, [
                el('th', { text: 'Data Store' }), el('th', { text: 'Location' }), el('th', { text: 'Connector' }), el('th', { text: 'Attached Engines' }),
                el('th', { text: 'ACL / Grounding Mode' }), el('th', { text: 'Status' }), el('th', { text: 'Last Sync' })
              ])]),
              el('tbody', null, stores.map((d) => {
                const loc = d.location || 'global';
                return el('tr', null, [
                  el('td', { className: 'mono', style: 'font-weight:600;', text: d.name }),
                  el('td', null, [el('span', { className: 'badge ' + (loc === 'us' ? 'badge-blue' : 'badge-neutral'), text: loc })]),
                  el('td', { text: d.connector }),
                  el('td', { text: d.docs === null || d.docs === undefined ? (d.engines || 'Unattached') : fmtNum(d.docs) }),
                  el('td', { text: d.aclMode + (d.sdpProtected === true ? ' (SDP On)' : '') }),
                  el('td', null, [el('span', { className: 'badge ' + (d.syncStatus === 'Healthy' || d.syncStatus === 'Active' ? 'badge-green' : 'badge-amber'), text: d.syncStatus })]),
                  el('td', { style: 'color:var(--text-muted);', text: d.lastSync || '-' })
                ]);
              }))
            ])
          ])
        : el('p', { className: 'card-sub', text: 'No Discovery Engine data stores detected across global or us.' })
    ]));

    root.appendChild(el('section', { className: 'card', id: 'discovery-engines-card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Gemini Enterprise Apps & Engines (' + engines.length + ')' }),
          el('p', { className: 'card-sub', text: 'Multi-region union across Discovery Engine locations/global and locations/us.' })
        ]),
        el('span', { className: 'badge badge-blue', text: engines.length + ' total engines' })
      ]),
      engines.length
        ? el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [el('tr', null, [
                el('th', { text: 'Engine Name' }), el('th', { text: 'Location' }), el('th', { text: 'Solution Type' }),
                el('th', { text: 'Data Stores' }), el('th', { text: 'Created' })
              ])]),
              el('tbody', null, engines.map((e) => {
                const loc = e.location || 'global';
                return el('tr', null, [
                  el('td', { className: 'mono', style: 'font-weight:600;', text: e.displayName || e.id }),
                  el('td', null, [el('span', { className: 'badge ' + (loc === 'us' ? 'badge-blue' : 'badge-neutral'), text: loc })]),
                  el('td', { text: e.solutionType || '-' }),
                  el('td', { text: fmtNum(e.dataStoreCount || 0) }),
                  el('td', { style: 'color:var(--text-muted);', text: e.createdAt || '-' })
                ]);
              }))
            ])
          ])
        : el('p', { className: 'card-sub', text: 'Run "Refresh Live (GCP REST)" to enumerate Discovery Engine apps across global + us.' })
    ]));
  }

  function renderSecurityTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const sec = snap.security || {};
    const auditDone = Boolean(snap.auditCompleted);
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Security & Compliance Posture \u00B7 ' + pidLabel }),
          el('p', { className: 'card-sub', text: auditDone ? 'Verified from live project telemetry (Cloud Run + IAM REST; run Deep Audit for Org Policies & SA keys).' : 'Showing baseline guardrails (Audit Pending) \u2014 run Refresh Live (GCP REST) or drift audit to verify live state.' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
          el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Run 5-Point IAM Audit \u2192', onClick: () => runInAgent('/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on project <YOUR_PROJECT_ID>.') }),
          el('button', { type: 'button', className: 'btn btn-sm', text: 'Check WIF Pools (Err 701) \u2192', onClick: () => runInAgent('/admin-wif-entra-setup List existing Workforce Identity Pools for project <YOUR_PROJECT_ID> org read-only and verify 1-provider IAP compliance.') })
        ])
      ]),
      el('div', { className: 'grid-3' }, [
        { k: 'CMEK Encryption', v: sec.cmekStatus || 'Pending Check', ok: auditDone && sec.cmekStatus && !String(sec.cmekStatus).includes('Check') },
        { k: 'Authentication (WIF)', v: sec.authMode || 'Pending Check', ok: auditDone && sec.wifPoolSingleProvider === true },
        { k: 'Resource Access Control', v: sec.resourceAccessControl || 'Pending Check', ok: auditDone && (sec.orgPoliciesEnforced === true || (sec.unauthenticatedServices === 0 && (sec.cloudRunServices || []).length > 0)) }
      ].map((p) => el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: p.k }),
        el('div', { style: 'font-weight:700;font-size:13.5px;margin:5px 0;', text: p.v }),
        el('span', { className: 'badge ' + (p.ok ? 'badge-green' : 'badge-amber'), text: p.ok ? 'Verified' : 'Pending Deep Audit' })
      ])))
    ]));

    const primDetail = typeof sec.ownerBindings === 'number' ? (sec.primitiveRoles + ' (' + sec.ownerBindings + ' owner \u00B7 ' + (sec.editorBindings || 0) + ' editor)') : String(sec.primitiveRoles);
    const checks = [
      { name: 'Primitive Roles (roles/owner, roles/editor)', val: sec.primitiveRoles === null ? null : primDetail, known: typeof sec.primitiveRoles === 'number', ok: sec.primitiveRoles === 0, target: '0 bindings' },
      { name: 'Default Compute SA on Cloud Run', val: sec.defaultComputeSaServices, known: typeof sec.defaultComputeSaServices === 'number', ok: sec.defaultComputeSaServices === 0, target: '0 services' },
      { name: 'Unauthenticated Cloud Run Endpoints', val: sec.unauthenticatedServices, known: typeof sec.unauthenticatedServices === 'number', ok: sec.unauthenticatedServices === 0, target: '0 allUsers' },
      { name: 'User-Managed SA JSON Keys', val: sec.userManagedSaKeys, known: typeof sec.userManagedSaKeys === 'number', ok: sec.userManagedSaKeys === 0, target: '0 keys' },
      { name: 'Org Policies (allowedIngress & Domain Sharing)', val: sec.orgPoliciesEnforced === null ? null : (sec.orgPoliciesEnforced ? 'Configured' : 'Missing'), known: typeof sec.orgPoliciesEnforced === 'boolean', ok: sec.orgPoliciesEnforced === true, target: 'Enforced' },
      { name: 'SharePoint Sites.Selected Least-Privilege', val: sec.sharepointReadOnly === null ? null : (sec.sharepointReadOnly ? 'Read-Only Default' : 'Elevated'), known: typeof sec.sharepointReadOnly === 'boolean', ok: sec.sharepointReadOnly === true, target: 'Read-First' }
    ];

    const runServices = sec.cloudRunServices || [];
    root.appendChild(el('section', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: '6-Point Security Control Matrix' }),
          el('span', { className: 'badge ' + (auditDone ? 'badge-green' : 'badge-amber'), text: auditDone ? 'Live Audit' : 'Pending Audit' })
        ]),
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [el('th', { text: 'Control' }), el('th', { text: 'Observed' }), el('th', { text: 'Status' })])]),
            el('tbody', null, checks.map((c) => {
              const showPending = !auditDone || !c.known || c.val === null || c.val === undefined;
              return el('tr', null, [
                el('td', { style: 'font-weight:600;', text: c.name }),
                el('td', { className: 'mono', text: showPending ? ('Deep Audit (' + c.target + ')') : String(c.val) }),
                el('td', null, [el('span', { className: 'badge ' + (showPending ? 'badge-amber' : c.ok ? 'badge-green' : 'badge-red'), text: showPending ? 'Deep Audit' : c.ok ? 'PASS' : 'ACTION' })])
              ]);
            }))
          ])
        ])
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Zone 2 Cloud Run + IAP Service Inventory' }),
          el('span', { className: 'badge badge-blue', text: runServices.length + ' Services' })
        ]),
        runServices.length
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [el('tr', null, [el('th', { text: 'Service' }), el('th', { text: 'Runtime SA' }), el('th', { text: 'Auth' }), el('th', { text: 'Posture' })])]),
                el('tbody', null, runServices.map((s) => el('tr', null, [
                  el('td', { className: 'mono', style: 'font-weight:600;', text: s.name }),
                  el('td', { className: 'mono', style: 'font-size:10.5px;', text: s.sa }),
                  el('td', { text: s.auth }),
                  el('td', null, [el('span', { className: 'badge ' + (s.status === 'Compliant' ? 'badge-green' : 'badge-amber'), text: s.status })])
                ])))
              ])
            ])
          : el('p', { className: 'card-sub', text: 'No Cloud Run services found in this project.' })
      ])
    ]));
  }

  function renderTokenomicsTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const tk = snap.tokenomics || {};
    const baic = tk.baicTokenomics || {};
    const baicSummary = baic.summary || {};
    const baicUsers = Array.isArray(baic.perUserBreakdown) ? baic.perUserBreakdown : [];
    const baicModels = Array.isArray(baic.baicModels) ? baic.baicModels : [];
    const geModels = Array.isArray(tk.geModels) && tk.geModels.length ? tk.geModels : (tk.models || []);
    const sc = tk.spendCaps || {};
    const uc = tk.userCaps || {};
    const ucRows = Array.isArray(uc.rows) ? uc.rows : [];
    const ucSummary = uc.summary || {};
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    const simPoolUsd = SIM.seats * SIM.pupm;
    const simActiveUsers = Math.max(1, Math.round(SIM.seats * (SIM.activePct / 100)));
    const simCostPerActive = SIM.cloudFloor / simActiveUsers;
    const isLive = !snap.sampleData;

    root.appendChild(el('div', { className: 'notice-box', style: 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;' }, [
      el('div', { style: 'flex:1 1 360px;' }, [
        el('strong', { text: 'Tokenomics, Spend Caps & Metadata-Only Telemetry (' + pidLabel + '): ' }),
        el('span', { text: '1P Gemini Frontier runs inside paid pooled quotas (2 meters: Thinking & Reasoning + VM Sandbox); cached tokens are a subset of input tokens (totalTokenCount is authoritative). Third-party models (Anthropic Claude) are billed PayGo outside pooled quota.' })
      ]),
      el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
        el('button', {
          type: 'button',
          id: 'btn-tokenomics-refresh-live',
          className: 'btn btn-primary btn-sm',
          text: LIVE_REFRESHING ? 'Refreshing Live...' : 'Refresh Live (GCP REST)',
          onClick: () => refreshLiveDashboards()
        }),
        el('button', {
          type: 'button',
          id: 'btn-setup-token-logging-spend-caps',
          className: 'btn btn-sky btn-sm',
          'data-cta': 'tokenomics-setup-logging-spend-caps',
          text: 'Set Up Per-User Token Logging & Spend Caps \u2192',
          onClick: () => runInAgent(buildTokenLoggingAndSpendCapsPrompt())
        })
      ])
    ]));

    // KPI 1: Paid vs Trial Seat Pool
    const hasTrialSplit = typeof tk.paidSeats === 'number' || typeof tk.trialSeats === 'number';
    const kpi1Val = hasTrialSplit && tk.paidSeats === 0 && (tk.trialSeats || 0) > 0
      ? 'Trial ($0 Pool)'
      : fmtOptUsd(tk.pooledQuotaUsd, 'N/A');
    const kpi1Note = hasTrialSplit
      ? (fmtNum(tk.paidSeats || 0) + ' paid \u00B7 ' + fmtNum(tk.trialSeats || 0) + ' Free Trial (' + ((tk.editionBreakdown && tk.editionBreakdown.length) || 0) + ' configs)')
      : (fmtOptNum(tk.seats, '0') + ' seats \u00D7 ' + fmtOptUsd(tk.listPupmUsd, '$30') + ' list PUPM');

    // KPI 2: Live Combined Tokens + Cache Hit % + Est. PayGo USD
    const combinedTokVal = isLive
      ? fmtCompactTokens(tk.combinedTokens || baicSummary.totalTokens || 0)
      : (typeof tk.mtdPoolBurnUsd === 'number' ? fmtUsd(tk.mtdPoolBurnUsd) : 'Sample');
    const kpi2Note = isLive
      ? ('Cache Hit: ' + (baicSummary.cacheHitPct || 0) + '% (~' + fmtUsdExact(baicSummary.estCacheSavingsUsd || 0) + ' saved) \u00B7 Est. PayGo: ' + fmtUsdExact(baicSummary.totalEstPaygUsd || 0))
      : ('MTD Pool Burn (' + fmtOptUsd(tk.thinkingMeterUsd, '0') + ' Thinking \u00B7 ' + fmtOptUsd(tk.vmSandboxMeterUsd, '0') + ' VM)');

    // KPI 3: Live 3P Anthropic Spend & Tokens
    const has3p = Boolean(tk.allow3pModels) || Number(tk.anthropicCalls || 0) > 0;
    const kpi3Val = tk.allow3pModels === null
      ? 'Check Console'
      : has3p ? 'Enabled (PayGo)' : (isLive ? '1P Only (Live)' : 'OFF (1P First)');
    const kpi3Note = '3P Spend: ' + fmtUsdExact(tk.claudePaygoUsd || 0) + ' \u00B7 ' + fmtCompactTokens(tk.anthropicTokens || 0) + ' tokens (' + fmtNum(tk.anthropicCalls || 0) + ' calls)';

    // KPI 4: Live Project Spend Caps (aiplatform + run) & Single-User Quota Limit
    let capVal = tk.paygoAboveQuotaEnabled ? 'Enabled' : 'Capped / OFF';
    if (isLive) {
      if (sc.status === 'configured') {
        capVal = sc.aiplatformCap
          ? ('AI Cap: ' + fmtUsd(sc.aiplatformCap.amountUsd) + ' (' + sc.aiplatformCap.outputState + ')')
          : ('Configured (' + ((sc.budgets && sc.budgets.length) || 0) + ')');
      } else if (sc.status === 'api-disabled') capVal = 'Budgets API Off';
      else if (sc.status === 'permission-denied') capVal = 'Permission Needed';
      else if (sc.status === 'none-for-project') capVal = 'No Cap Set';
      else if (sc.status === 'no-billing') capVal = 'No Billing Account';
    }
    const singleUserLimitText = (baicSummary.quotaTypes && baicSummary.quotaTypes.length)
      ? baicSummary.quotaTypes.join(', ')
      : 'Single-User: 1x-10x Console';
    const capNote = sc.cloudRunCap
      ? ('Cloud Run Cap: ' + fmtUsd(sc.cloudRunCap.amountUsd) + ' (' + sc.cloudRunCap.outputState + ') \u00B7 ' + singleUserLimitText)
      : (singleUserLimitText + ' \u00B7 Run Floor: ' + fmtOptUsd(tk.monthlyCloudFloorUsd, 'N/A'));
    const showResellerCapHint = isLive && (
      sc.status === 'permission-denied' ||
      sc.status === 'no-billing' ||
      sc.status === 'api-disabled' ||
      sc.status === 'none-for-project'
    );
    const fmtCapUsd = (v) => {
      const n = Number(v);
      return Number.isInteger(n)
        ? ('$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 }))
        : fmtUsdExact(n);
    };
    const currentMonthUtc = String(uc.currentMonth || new Date().toISOString().slice(0, 7));
    const ucBillingTz = String(uc.billingTimezone || 'America/Los_Angeles');
    const ucMonthRows = ucRows.filter((r) => String(r.month || '') === currentMonthUtc);
    const ucModeRaw = String(uc.mode || 'unknown').toLowerCase();
    const ucMode = (ucModeRaw === 'monitor' || ucModeRaw === 'enforce') ? ucModeRaw : 'unknown';
    const ucCapUsd = (uc.monthlyCapUsd !== null && uc.monthlyCapUsd !== undefined && Number.isFinite(Number(uc.monthlyCapUsd)))
      ? Number(uc.monthlyCapUsd)
      : null;
    const ucWeeklyCapUsd = (uc.weeklyQuotaCapUsd !== null && uc.weeklyQuotaCapUsd !== undefined && Number.isFinite(Number(uc.weeklyQuotaCapUsd)) && Number(uc.weeklyQuotaCapUsd) > 0)
      ? Number(uc.weeklyQuotaCapUsd)
      : null;
    const ucIsStale = Boolean(uc.stale) || (uc.updatedAt ? (Date.now() - Date.parse(uc.updatedAt) > 15 * 60 * 1000) : false);
    const ucCappedCount = ucMonthRows.filter((r) => String(r.state || '').toLowerCase() === 'capped').length;
    const ucTotalUsd = Number(ucMonthRows.reduce((a, r) => a + Number(r.usd || 0), 0).toFixed(4));

    const kpi4Children = [
      el('div', { className: 'kpi-label', text: 'Project Spend Caps & User Limit' }),
      el('div', { className: 'kpi-val', id: 'kpi-project-cap-val', style: 'font-size:17px;', text: capVal }),
      el('div', { className: 'kpi-note', text: capNote })
    ];
    if (isLive) {
      let ucLine = uc.available
        ? (ucMode === 'monitor'
            ? ('User caps (' + currentMonthUtc + '): metering only \u2014 nobody is blocked \u00B7 ' + ucMonthRows.length + ' user(s)')
            : ucMode === 'enforce'
              ? ('User caps (' + currentMonthUtc + '): blocking is on \u00B7 ' + ucCappedCount + ' capped / ' + ucMonthRows.length + ' user(s)')
              : ('User caps (' + currentMonthUtc + '): mode unknown \u00B7 ' + ucMonthRows.length + ' user(s)'))
        : 'User caps: Not configured (optional reseller option)';
      if (uc.available && ucCapUsd !== null) ucLine += ' \u00B7 default cap ' + fmtCapUsd(ucCapUsd);
      if (uc.available && ucIsStale) ucLine += ' \u00B7 service not reporting';
      kpi4Children.push(el('div', {
        className: 'kpi-note',
        id: 'kpi-user-caps-line',
        style: 'margin-top:4px;padding-top:4px;border-top:1px dashed var(--border);',
        text: ucLine
      }));
    }
    if (showResellerCapHint) {
      kpi4Children.push(el('button', {
        type: 'button',
        id: 'btn-reseller-user-spend-caps',
        className: 'btn btn-sky btn-sm',
        style: 'margin-top:6px;',
        'data-cta': 'tokenomics-reseller-spend-caps',
        text: (sc.status === 'permission-denied' || sc.status === 'no-billing')
          ? 'Reseller / Restricted Billing? /admin-user-spend-caps \u2192'
          : 'Reseller User Cap Option: /admin-user-spend-caps \u2192',
        onClick: () => runInAgent(buildUserSpendCapsPrompt())
      }));
    }

    root.appendChild(el('section', { className: 'grid-4' }, [
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: hasTrialSplit ? 'Paid vs Trial Seat Pool' : 'Included Pooled Quota' }),
        el('div', { className: 'kpi-val ge-green', style: 'font-size:20px;', text: kpi1Val }),
        el('div', { className: 'kpi-note', text: kpi1Note })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: isLive ? 'Combined AI Tokens & Est. PayGo' : 'MTD Pool Burn' }),
        el('div', { className: 'kpi-val', style: 'font-size:20px;', text: combinedTokVal }),
        el('div', { className: 'kpi-note', text: kpi2Note })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: '3P Models (Anthropic)' }),
        el('div', { className: 'kpi-val', style: 'font-size:18px;', text: kpi3Val }),
        el('div', { className: 'kpi-note', text: kpi3Note })
      ]),
      el('div', { className: 'kpi-card', id: 'kpi-project-spend-caps' }, kpi4Children)
    ]));

    const pooledQuotaCard = buildPooledQuotaCard(tk.pooledQuota, 'tokenomics-pooled-quota-panel');
    if (pooledQuotaCard) root.appendChild(pooledQuotaCard);

    const buildUserCapsCard = (rows, isFallback) => {
      const modeBadgeCls = ucMode === 'enforce' ? 'badge-red' : (ucMode === 'monitor' ? 'badge-amber' : 'badge-neutral');
      const modeBadgeTxt = ucMode === 'enforce'
        ? 'Blocking is on'
        : (ucMode === 'monitor' ? 'Metering only \u2014 nobody is blocked' : 'Mode: unknown');
      const modeSubTxt = ucMode === 'enforce'
        ? 'Service is in enforce mode (blocking is on). '
        : (ucMode === 'monitor'
            ? 'Service is in monitor mode (metering only and nobody is blocked). '
            : 'Service status/service document not found (older build; mode is unknown). ');
      const headerBadges = [
        el('span', { className: 'badge ' + modeBadgeCls, id: 'user-caps-mode-badge', text: modeBadgeTxt }),
      ];
      if (ucIsStale) {
        headerBadges.push(el('span', { className: 'badge badge-amber', id: 'user-caps-stale-badge', text: 'service not reporting' }));
      }
      if (ucWeeklyCapUsd !== null) {
        headerBadges.push(el('span', { className: 'badge badge-blue', id: 'user-caps-weekly-badge', text: 'Weekly pool cap ' + fmtCapUsd(ucWeeklyCapUsd) }));
      }
      headerBadges.push(el('span', {
        className: 'badge badge-neutral',
        id: 'user-caps-mtd-badge',
        text: fmtUsdExact(ucTotalUsd) + ' MTD (' + currentMonthUtc + ')' + (ucCappedCount > 0 ? ' \u00B7 ' + ucCappedCount + ' capped' : '')
      }));

      return el('section', { className: 'card', id: isFallback ? 'per-user-token-leaderboard' : 'user-caps-leaderboard' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', {
              className: 'card-title',
              text: (isFallback ? 'Per-User Tokenomics & User Caps (' : 'User Caps \u2014 Server-Side Totals (') + rows.length + ' \u00B7 ' + currentMonthUtc + ')'
            }),
            el('p', {
              className: 'card-sub',
              text: modeSubTxt +
                (isFallback
                  ? 'Firestore agy-spend-caps (shown while log-based rows are empty or zero-retention exclusion is active). '
                  : 'Firestore agy-spend-caps/usage & status/service. ') +
                'Billing cycle ' + currentMonthUtc + ' (' + ucBillingTz + ') only. Server-side cap, applied within minutes; stores the user\'s email and usage totals; never prompts, code or responses.'
            })
          ]),
          el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;align-items:center;' }, headerBadges)
        ]),
        rows.length > 0
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [el('tr', null, [
                  el('th', { text: 'User' }),
                  el('th', { text: 'Month' }),
                  el('th', { text: 'Spend vs default cap (' + currentMonthUtc + ')' }),
                  el('th', { text: 'Weekly Pool' }),
                  el('th', { text: 'Overage / 3P' }),
                  el('th', { text: 'State' }),
                  el('th', { text: 'WTU' }),
                  el('th', { text: 'Tokens' }),
                  el('th', { text: 'Calls' }),
                  el('th', { text: 'Updated' })
                ])]),
                el('tbody', null, rows.map((r) => {
                  const st = String(r.state || 'ok').toLowerCase();
                  const stCls = st === 'capped' ? 'badge-red' : (st === 'cooldown' ? 'badge-amber' : 'badge-green');
                  const rawUsd = Number(r.usd || 0);
                  const resetOffsetMonthly = Number(r.resetOffsetMonthlyUsd || 0);
                  const effUsd = (r.effectiveMonthlyUsd !== undefined && Number.isFinite(Number(r.effectiveMonthlyUsd)))
                    ? Number(r.effectiveMonthlyUsd)
                    : Math.max(0, rawUsd - resetOffsetMonthly);
                  const spendText = ucCapUsd !== null
                    ? (fmtUsdExact(effUsd) + ' of ' + fmtCapUsd(ucCapUsd))
                    : (fmtUsdExact(effUsd) + ' (cap unknown)');
                  const spendCellNodes = [el('div', { style: 'font-weight:700;', text: spendText })];
                  if (resetOffsetMonthly > 0) {
                    spendCellNodes.push(el('div', {
                      style: 'font-size:10.5px;color:var(--text-muted);',
                      text: 'Hist: ' + fmtUsdExact(rawUsd) + ' \u00B7 Reset -' + fmtUsdExact(resetOffsetMonthly)
                    }));
                  }
                  const weeklyUsd = Number(r.weeklyInQuotaUsd || 0);
                  const weeklyText = ucWeeklyCapUsd !== null
                    ? (fmtUsdExact(weeklyUsd) + ' / ' + fmtCapUsd(ucWeeklyCapUsd))
                    : (weeklyUsd > 0 ? fmtUsdExact(weeklyUsd) : '--');
                  const overageUsd = Number(r.overageUsd || 0);
                  const thirdPartyUsd = Number(r.thirdPartyUsd || 0);
                  const overageText = (overageUsd > 0 || thirdPartyUsd > 0)
                    ? (fmtUsdExact(overageUsd) + (thirdPartyUsd > 0 ? ' (3P ' + fmtUsdExact(thirdPartyUsd) + ')' : ''))
                    : '$0.00';
                  const capReason = String(r.capReason || '').toLowerCase();
                  const stateNodes = [el('span', { className: 'badge ' + stCls, text: st })];
                  if (capReason && (st === 'capped' || st === 'cooldown')) {
                    stateNodes.push(el('div', { style: 'font-size:10px;color:var(--text-muted);margin-top:2px;', text: capReason }));
                  }
                  return el('tr', null, [
                    el('td', { className: 'mono', style: 'font-weight:600;', text: r.user || '-' }),
                    el('td', { className: 'mono', text: r.month || '-' }),
                    el('td', { className: 'mono' }, spendCellNodes),
                    el('td', { className: 'mono', text: weeklyText }),
                    el('td', { className: 'mono', text: overageText }),
                    el('td', null, stateNodes),
                    el('td', { className: 'mono', text: fmtNum(Math.round(r.wtu || 0)) }),
                    el('td', { className: 'mono', text: fmtCompactTokens(r.tokens || 0) }),
                    el('td', { className: 'mono', text: fmtNum(r.calls || 0) }),
                    el('td', { style: 'font-size:10.5px;color:var(--text-muted);', text: (r.updatedAt || '').slice(0, 19) || '-' })
                  ]);
                }))
              ])
            ])
          : el('p', { className: 'card-sub', text: 'No usage records for ' + currentMonthUtc + ' yet (prior months are excluded from MTD totals).' })
      ]);
    };

    const buildUserCapsNotConfiguredCard = () => el('section', { className: 'card', id: 'user-caps-setup-pill' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
            el('h3', { className: 'card-title', text: 'User Caps (Server-Side, Reseller Billing Option)' }),
            el('span', { className: 'badge badge-amber', text: 'Not Configured' })
          ]),
          el('p', {
            className: 'card-sub',
            text: 'Server-side cap, applied within minutes, for reseller or channel-billed projects where Cloud Billing per-user caps are unavailable. Stores the user\'s email and usage totals; never prompts, code or responses.'
          })
        ]),
        el('button', {
          type: 'button',
          id: 'btn-setup-user-caps',
          className: 'btn btn-sky btn-sm',
          'data-cta': 'tokenomics-setup-user-caps',
          text: 'Set Up User Caps (/admin-user-spend-caps) \u2192',
          onClick: () => runInAgent(buildUserSpendCapsPrompt())
        })
      ])
    ]);

    // Per-User Token, WTU & Est. Cost Leaderboard OR Firestore User Caps Fallback OR Setup Readiness Card
    if (baicUsers.length > 0) {
      root.appendChild(el('section', { className: 'card', id: 'per-user-token-leaderboard' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Per-User Token, WTU & Est. Cost Leaderboard (' + baicUsers.length + ')' }),
            el('p', { className: 'card-sub', text: 'Source: ' + (baic.sourceTable || baic.sourceMode || 'live') + ' \u00B7 Metadata-only logging (no prompts, code or responses; includes each user\'s email); cached tokens are a subset of input tokens.' })
          ]),
          el('span', { className: 'badge badge-green', text: fmtNum(baicSummary.totalCalls || 0) + ' BAIC calls \u00B7 ' + fmtCompactTokens(baicSummary.totalTokens || 0) + ' tok' })
        ]),
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [
              el('th', { text: 'User' }),
              el('th', { text: 'Provider' }),
              el('th', { text: 'Models' }),
              el('th', { text: 'Surfaces' }),
              el('th', { text: 'Calls / Sess' }),
              el('th', { text: 'Input (Cached %)' }),
              el('th', { text: 'Output + Thoughts' }),
              el('th', { text: 'Total Tokens' }),
              el('th', { text: 'WTU' }),
              el('th', { text: 'Est. PayGo' }),
              el('th', { text: 'Quota' })
            ])]),
            el('tbody', null, baicUsers.map((u) => el('tr', null, [
              el('td', { className: 'mono', style: 'font-weight:600;', text: u.user || '-' }),
              el('td', null, [el('span', { className: 'badge ' + (String(u.provider || '').toLowerCase() === 'google' ? 'badge-blue' : 'badge-amber'), text: u.provider || 'Google' })]),
              el('td', { style: 'font-size:11px;max-width:210px;', text: u.models || '-' }),
              el('td', { style: 'font-size:11px;color:var(--text-muted);', text: u.surfaces || '-' }),
              el('td', { className: 'mono', text: fmtNum(u.calls) + ' / ' + fmtNum(u.sessions) }),
              el('td', { className: 'mono', text: fmtCompactTokens(u.inputTokens) + ' (' + (u.cacheHitPct || 0) + '%)' }),
              el('td', { className: 'mono', text: fmtCompactTokens(Number(u.outputTokens || 0) + Number(u.thoughtsTokens || 0)) }),
              el('td', { className: 'mono', style: 'font-weight:700;', text: fmtCompactTokens(u.totalTokens) }),
              el('td', { className: 'mono', text: fmtNum(Math.round(u.wtu || 0)) }),
              el('td', { className: 'mono', text: fmtUsdExact(u.estPaygUsd || 0) }),
              el('td', { style: 'font-size:10.5px;color:var(--text-muted);', text: u.quotaTypes || '-' })
            ])))
          ])
        ])
      ]));
      if (uc.available || ucMonthRows.length > 0) {
        root.appendChild(buildUserCapsCard(ucMonthRows, false));
      } else if (isLive) {
        root.appendChild(buildUserCapsNotConfiguredCard());
      }
    } else if (uc.available || ucMonthRows.length > 0) {
      root.appendChild(buildUserCapsCard(ucMonthRows, true));
    } else {
      root.appendChild(el('section', { className: 'card', id: 'tokenomics-setup-readiness-card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Per-User Tokenomics Setup Readiness' }),
            el('p', { className: 'card-sub', text: (baic.error || 'No businessaicode.googleapis.com/inference_response logs or BigQuery export found yet.') + ' Enable Metadata-only logging (no prompts, code or responses; includes each user\'s email) with Prompts & responses OFF and route to _AllLogs or ai_token_analytics.' })
          ]),
          el('button', {
            type: 'button',
            id: 'btn-readiness-setup-token-logging',
            className: 'btn btn-primary btn-sm',
            text: 'Set Up Per-User Token Logging & Spend Caps \u2192',
            onClick: () => runInAgent(buildTokenLoggingAndSpendCapsPrompt())
          })
        ])
      ]));
      root.appendChild(buildUserCapsNotConfiguredCard());
    }

    // Interactive What-If Floor & Quota Estimator + 3P Model Governance Matrix
    const seatsValEl = el('strong', { id: 'sim-seats-val', text: fmtNum(SIM.seats) });
    const activeValEl = el('strong', { id: 'sim-active-val', text: SIM.activePct + '% (' + fmtNum(simActiveUsers) + ' builders)' });
    const floorValEl = el('strong', { id: 'sim-floor-val', text: fmtUsd(SIM.cloudFloor) + ' / mo' });
    const simHeadlineEl = el('div', {
      id: 'sim-summary-headline',
      style: 'font-weight:700;margin-bottom:3px;',
      text: 'Projected Pooled Quota: ' + fmtUsd(simPoolUsd) + ' / mo  |  Zone 2 Floor / Active Builder: $' + simCostPerActive.toFixed(2)
    });
    const refreshSimDisplay = () => {
      const nextPool = SIM.seats * SIM.pupm;
      const nextBuilders = Math.max(1, Math.round(SIM.seats * (SIM.activePct / 100)));
      const nextPerActive = SIM.cloudFloor / nextBuilders;
      seatsValEl.textContent = fmtNum(SIM.seats);
      activeValEl.textContent = SIM.activePct + '% (' + fmtNum(nextBuilders) + ' builders)';
      floorValEl.textContent = fmtUsd(SIM.cloudFloor) + ' / mo';
      simHeadlineEl.textContent = 'Projected Pooled Quota: ' + fmtUsd(nextPool) + ' / mo  |  Zone 2 Floor / Active Builder: $' + nextPerActive.toFixed(2);
    };

    const simCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Floor-First Commercial & Quota Simulator' }),
        el('span', { className: 'badge badge-blue', text: 'Interactive Estimate' })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:10px;' }, [
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Licensed Seats' }), seatsValEl]),
          el('input', { id: 'sim-seats-slider', type: 'range', min: '50', max: '10000', step: '50', value: SIM.seats, onInput: (e) => { SIM.seats = Number(e.target.value); refreshSimDisplay(); } })
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Active Builder %' }), activeValEl]),
          el('input', { id: 'sim-active-slider', type: 'range', min: '5', max: '100', step: '1', value: SIM.activePct, onInput: (e) => { SIM.activePct = Number(e.target.value); refreshSimDisplay(); } })
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Ring-Fenced Zone 2 Cloud Floor (Monthly)' }), floorValEl]),
          el('input', { id: 'sim-floor-slider', type: 'range', min: '500', max: '25000', step: '250', value: SIM.cloudFloor, onInput: (e) => { SIM.cloudFloor = Number(e.target.value); refreshSimDisplay(); } })
        ]),
        el('div', { className: 'notice-box info' }, [
          simHeadlineEl,
          el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: 'Anchor Day-1 activation inside paid pooled seats + ring-fenced floor before expanding into multi-year FSP or GCP commits.' })
        ])
      ])
    ]);

    const modelsCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'AI Developer Tools \u2014 3P Model Posture (Read-Only)' }),
          el('p', { className: 'card-sub', text: 'Default policy: 1P Gemini Frontier first; enable 3P models only on explicit budget approval & Billing Spend Cap.' })
        ]),
        el('button', { type: 'button', className: 'btn btn-sm', text: 'Run _AllSpans Check \u2192', onClick: () => runInAgent('/admin-model-lifecycle Run the read-only Cloud Trace _AllSpans SQL query on project <YOUR_PROJECT_ID> to inventory active models.') })
      ]),
      el('div', { style: 'border:1px solid var(--border);border-radius:9px;overflow:hidden;' }, (tk.thirdPartyModels || []).map((m) => el('div', { className: 'toggle-row' }, [
        el('span', { text: m.name }),
        el('div', { style: 'display:flex;align-items:center;gap:8px;' }, [
          el('span', { style: 'font-size:11px;color:var(--text-muted);', text: m.enabled ? 'ON (PayGo)' : 'OFF' }),
          el('span', { className: 'toggle-pill' + (m.enabled ? ' on' : '') })
        ])
      ])))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [simCard, modelsCard]));

    // Combined Dual-Source Model Utilization Card (Antigravity BAIC Models + Gemini Enterprise _AllSpans Models)
    const maxBaicCalls = Math.max(1, ...baicModels.map((m) => m.calls || 0));
    const maxGeCalls = Math.max(1, ...geModels.map((m) => m.calls || 0));
    root.appendChild(el('section', { className: 'card', id: 'dual-model-utilization-card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Model Utilization \u2014 Antigravity (BAIC) & Gemini Enterprise (_AllSpans)' }),
        el('span', { className: 'badge badge-green', text: 'Exact Token & Pre-Disable Guard' })
      ]),
      el('div', { className: 'grid-2' }, [
        el('div', null, [
          el('div', { style: 'font-weight:700;font-size:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.03em;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid var(--border);', text: 'Antigravity BAIC Models (' + baicModels.length + ')' }),
          baicModels.length
            ? el('div', { className: 'bar-list' }, baicModels.map((m) => el('div', { className: 'bar-row' }, [
                el('div', { className: 'bar-meta' }, [
                  el('span', { className: 'mono', style: 'font-weight:600;', text: m.model }),
                  el('div', { className: 'bar-right' }, [
                    el('strong', { text: fmtNum(m.calls) + ' calls \u00B7 ' + fmtCompactTokens(m.inputTokens) + ' in / ' + fmtCompactTokens(m.outputTokens) + ' out (' + (m.cacheHitPct || 0) + '% cache)' }),
                    el('span', { className: 'badge ' + (String(m.provider || '').toLowerCase() === 'google' ? 'badge-blue' : 'badge-amber'), text: m.provider || 'Google' })
                  ])
                ]),
                el('div', { className: 'bar-track' }, [
                  el('div', { className: 'bar-fill', style: 'width:' + pct(m.calls, maxBaicCalls).toFixed(1) + '%;' })
                ])
              ])))
            : el('p', { className: 'card-sub', text: 'No BAIC inference_response models logged yet \u2014 click Set Up Per-User Token Logging.' })
        ]),
        el('div', null, [
          el('div', { style: 'font-weight:700;font-size:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.03em;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid var(--border);', text: 'Gemini Enterprise _AllSpans Models (' + geModels.length + ')' }),
          geModels.length
            ? el('div', { className: 'bar-list' }, geModels.map((m) => {
                const tokStr = (typeof m.inputTokens === 'number' || typeof m.outputTokens === 'number')
                  ? (' \u00B7 ' + fmtCompactTokens(m.inputTokens || 0) + ' in / ' + fmtCompactTokens(m.outputTokens || 0) + ' out')
                  : '';
                return el('div', { className: 'bar-row' }, [
                  el('div', { className: 'bar-meta' }, [
                    el('span', { className: 'mono', style: 'font-weight:600;', text: m.model }),
                    el('div', { className: 'bar-right' }, [
                      el('strong', { text: fmtNum(m.calls) + ' calls' + tokStr }),
                      el('span', { className: 'badge ' + (String(m.status || '').includes('GA') || String(m.status || '').includes('Live') ? 'badge-green' : 'badge-amber'), text: m.status || 'Live' })
                    ])
                  ]),
                  el('div', { className: 'bar-track' }, [
                    el('div', { className: 'bar-fill teal', style: 'width:' + pct(m.calls, maxGeCalls).toFixed(1) + '%;' })
                  ])
                ]);
              }))
            : el('p', { className: 'card-sub', text: 'No Gemini Enterprise _AllSpans model spans found in window.' })
        ])
      ])
    ]));
  }

  function renderPermissionsTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const tiers = (STATE && STATE.roleTiers) || [];
    const filtered = tiers.filter((r) => ACTIVE_ROLE_TIER === 'all' || r.tier === ACTIVE_ROLE_TIER);
    const pid = hasActiveProject() ? cfg.projectId : '<YOUR_PROJECT_ID>';

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Permissions, Security Groups & Org Policy Guardrails' }),
          el('p', { className: 'card-sub', text: 'Strict Least-Privilege is the default profile: resource-scoped actAs on wvapp-runtime only, zero permanent iam.serviceAccountAdmin for deployers, mandatory Org Policies.' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: 'Dry-Run Bootstrap Plan \u2192',
          onClick: () => runInAgent('/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the strict least-privilege dry-run provisioning plan.')
        })
      ]),
      el('div', { className: 'chip-row', style: 'margin-bottom:10px;' }, [
        { id: 'strict', label: 'Strict Least-Privilege (Default)' },
        { id: 'sandbox', label: 'Zone 2 Sandbox (Non-Prod Only)' },
        { id: 'bootstrap', label: 'IT Bootstrap-Only (JIT / PAM)' },
        { id: 'all', label: 'All Tiers' }
      ].map((t) => el('button', {
        type: 'button',
        className: 'chip' + (ACTIVE_ROLE_TIER === t.id ? ' active' : ''),
        text: t.label,
        onClick: () => { ACTIVE_ROLE_TIER = t.id; render(); }
      }))),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [el('th', { text: 'Role / Org Policy' }), el('th', { text: 'Profile Tier' }), el('th', { text: 'Purpose & Scope Boundary' })])]),
          el('tbody', null, filtered.map((r) => el('tr', null, [
            el('td', { className: 'mono', style: 'font-weight:600;', text: r.role }),
            el('td', null, [el('span', { className: 'badge ' + (r.tier === 'strict' ? 'badge-green' : r.tier === 'sandbox' ? 'badge-blue' : 'badge-amber'), text: r.group })]),
            el('td', { style: 'color:var(--text-muted);', text: r.scope })
          ])))
        ])
      ])
    ]));

    // Shared Runtime Service Account Card
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Pre-Bound Shared Runtime Service Account' }),
        el('span', { className: 'badge badge-green', text: 'Replaces Default Compute SA' })
      ]),
      el('div', { className: 'mono', style: 'margin-bottom:6px;font-weight:600;', text: 'wvapp-runtime@' + pid + '.iam.gserviceaccount.com' }),
      el('div', { style: 'font-size:12px;color:var(--text-muted);', text: 'Data-plane roles only: roles/datastore.user, roles/cloudsql.client, roles/cloudsql.instanceUser, roles/bigquery.jobUser, roles/bigquery.dataViewer. Deployer group receives roles/iam.serviceAccountUser scoped strictly to this single SA resource.' })
    ]));

    // Collapsible Layer 3 Zero-Code Customer Config Export (replaces removed User Handoff tab)
    const l3Card = el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:' + (LAYER3_OPEN ? '10px' : '0') + ';' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Layer 3 Zero-Code Customer Config (MDM / Drive Template)' }),
          el('p', { className: 'card-sub', text: 'Export validated agency-config.json (Intune / Jamf / GPO) and Antigravity Templates config for /deploy-cloudrun.' })
        ]),
        el('button', { type: 'button', className: 'btn btn-sm', text: LAYER3_OPEN ? 'Hide Config Generator' : 'Configure & Export', onClick: () => { LAYER3_OPEN = !LAYER3_OPEN; render(); } })
      ])
    ]);

    if (LAYER3_OPEN) {
      const fProj = el('input', { className: 'input', value: hasActiveProject() ? cfg.projectId : '', placeholder: 'my-agency-project-id' });
      const fReg = el('input', { className: 'input', value: cfg.region || 'us-east4', placeholder: 'us-east4' });
      const fDom = el('input', { className: 'input', value: cfg.domain || '', placeholder: 'agency.gov' });
      const fGrp = el('input', { className: 'input', value: cfg.groupEmail || '', placeholder: 'wv-cloudrun-deployers@agency.gov' });
      const preview = el('pre', { className: 'pre-code' });

      const refreshPreview = () => {
        const pVal = fProj.value.trim() || '<YOUR_PROJECT_ID>';
        const dVal = (fDom.value.trim() || '<YOUR_DOMAIN>').replace(/^@/, '');
        preview.textContent = JSON.stringify({
          schemaVersion: '1.0',
          org: { displayName: 'State of West Virginia', domain: dVal },
          gcp: {
            defaultProjectId: pVal,
            region: fReg.value.trim() || 'us-east4',
            accessMode: 'iap',
            authorizedPrincipal: 'group:' + (fGrp.value.trim() || 'wv-cloudrun-deployers@' + dVal),
            runtimeServiceAccount: 'wvapp-runtime@' + pVal + '.iam.gserviceaccount.com',
            createServiceAccountIfMissing: false,
            securityProfile: 'strict-least-privilege'
          }
        }, null, 2);
      };
      [fProj, fReg, fDom, fGrp].forEach((i) => i.addEventListener('input', refreshPreview));
      refreshPreview();

      l3Card.appendChild(el('div', { className: 'grid-2', style: 'margin-bottom:10px;' }, [
        el('label', null, [el('div', { className: 'kpi-label', text: 'GCP Project ID' }), fProj]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Region' }), fReg]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Identity Domain' }), fDom]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Authorized Deployer Security Group' }), fGrp])
      ]));
      l3Card.appendChild(preview);
      l3Card.appendChild(el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;margin-top:8px;' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Copy JSON',
          onClick: async () => {
            const ok = await copyTextSafe(preview.textContent);
            showToast(ok ? 'Copied Layer 3 agency-config.json' : 'Select and copy the JSON preview above');
          }
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: 'Validate & Save Locally',
          onClick: async () => {
            const res = await fetch('/api/layer3/save', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectId: fProj.value.trim(),
                region: fReg.value.trim(),
                domain: fDom.value.trim(),
                groupEmail: fGrp.value.trim(),
                accessMode: 'iap',
                profile: 'strict-least-privilege'
              })
            });
            const out = await res.json();
            if (!out.ok) { showToast(out.error || 'Validation failed'); return; }
            STATE.config = out.config;
            renderProjectHeader();
            showToast('Saved validated Layer 3 config & Antigravity Templates');
          }
        })
      ]));
    }
    root.appendChild(l3Card);
  }

  window.WVAdminUI = {
    el,
    showToast,
    copyText: async (text, okMsg) => {
      if (await copyTextSafe(text)) showToast(okMsg || 'Copied to clipboard');
      else showToast('Clipboard blocked — copy manually from preview.');
    },
    dispatchPrompt: (prompt, title) => runInAgent(prompt, title),
  };

  function renderMdmPolicyTab(root) {
    const cfg = (STATE && STATE.config) || {};
    if (window.WVMdmSettings && typeof window.WVMdmSettings.render === 'function') {
      const nodes = window.WVMdmSettings.render({
        ui: window.WVAdminUI,
        state: STATE,
        activeProject: cfg.projectId || '',
        rerender: () => render(),
      });
      for (const n of nodes) {
        if (n) root.appendChild(n);
      }
      return;
    }
    root.appendChild(el('div', { className: 'card' }, [
      el('h3', { className: 'card-title', text: 'MDM Policy Builder Loading' }),
      el('p', { className: 'card-sub', text: 'Restart WV Admin Center sidecar if mdm_settings_ui.js has not reloaded yet, or run /admin-mdm-policy in chat.' }),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        'data-cta': 'mdm-chat-fallback',
        text: 'Run /admin-mdm-policy \u2192',
        onClick: () => runInAgent('/admin-mdm-policy Check read-only whether any OS admin_settings.json exists and walk me through a safe pilot plan.', 'Antigravity MDM Policy'),
      }),
    ]));
  }

  function switchTab(nextTab) {
    ACTIVE_TAB = nextTab;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === ACTIVE_TAB);
    });
    render();
  }

  function render() {
    const root = document.getElementById('view-root');
    if (!root || !STATE) return;
    const activeEl = document.activeElement;
    const focusId = activeEl && (activeEl.id === 'playbooks-search-input' || activeEl.id === 'user-filter-input' || (activeEl.id && activeEl.id.startsWith('mdm-'))) ? activeEl.id : '';
    const selStart = focusId && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    root.textContent = '';
    if (ACTIVE_TAB === 'admin') renderAdminHome(root);
    else if (ACTIVE_TAB === 'playbooks') renderPlaybooks(root);
    else if (ACTIVE_TAB === 'dashboards') renderDashboards(root);
    else if (ACTIVE_TAB === 'security') renderSecurityTab(root);
    else if (ACTIVE_TAB === 'tokenomics') renderTokenomicsTab(root);
    else if (ACTIVE_TAB === 'permissions') renderPermissionsTab(root);
    else if (ACTIVE_TAB === 'mdm') renderMdmPolicyTab(root);
    if (focusId) {
      const nextEl = document.getElementById(focusId);
      if (nextEl && typeof nextEl.focus === 'function') {
        nextEl.focus();
        if (selStart !== null && typeof nextEl.setSelectionRange === 'function') {
          try { nextEl.setSelectionRange(selStart, selStart); } catch {}
        }
      }
    }
  }

  function init() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab') || 'admin'));
    });
    const pillBtn = document.getElementById('btn-project-pill');
    if (pillBtn) pillBtn.addEventListener('click', () => { PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN; renderProjectHeader(); });
    const themeBtn = document.getElementById('btn-theme');
    if (themeBtn && !themeBtn.__agyBound && typeof window.__toggleAgyTheme !== 'function') {
      themeBtn.addEventListener('click', () => {
        const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      });
    }
    const refBtn = document.getElementById('btn-refresh');
    if (refBtn) refBtn.addEventListener('click', () => { loadState(); showToast('Reloaded local state & gcloud configs'); });
    loadState();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
