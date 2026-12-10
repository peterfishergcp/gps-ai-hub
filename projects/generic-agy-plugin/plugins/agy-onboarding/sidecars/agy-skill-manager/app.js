(function () {
  'use strict';

  const LAYOUT_KEY = 'agy-skills-layout';
  function readSkillsLayout() {
    try {
      return window.localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  }

  let appState = null;
  let skillsCategory = 'all';
  let skillsSearch = '';
  let skillsLayout = readSkillsLayout();
  let showOtherPlugins = false;
  let showCreateSkillDrawer = false;
  let showClawyDrawer = false;
  let clawyInputText = '';
  let clawyResponse = null; // { mode: 'matches'|'workspace'|'chat'|'voice_note'|'live_launched', query, message, matches: [] }
  let clawyVoiceState = 'idle'; // 'idle' | 'recording' | 'saving' (Voice Note fallback)
  let clawyVoiceStatus = '';
  let clawyVoiceIsError = false;
  let clawyVoiceElapsedSec = 0;
  let clawyMediaStream = null;
  let clawyMediaRecorder = null;
  let clawyMediaChunks = [];
  let clawyRecordMime = 'audio/webm';
  let clawyRecordCancel = false;
  let clawyRecordTimer = null;
  let clawyMeterCtx = null;
  let clawyMeterAnalyser = null;
  let clawyMeterRaf = 0;
  const MAX_VOICE_SECONDS = 60;
  // Real-time Vertex AI Gemini Live state
  let liveState = 'idle'; // 'idle' | 'connecting' | 'live' | 'fallback' | 'error'
  let liveSessionId = '';
  let liveMeta = null; // { projectId, location, voiceName, model, authSource }
  let liveCaps = null; // cached GET /api/clawy/live/status
  let liveMuted = false;
  let liveSpeaking = false;
  let liveErrorText = '';
  let liveShowSettings = false;
  let liveUserTranscript = '';
  let liveModelTranscript = '';
  let liveMicStream = null;
  let liveInputCtx = null;
  let liveProcessor = null;
  let livePcmChunks = [];
  let livePcmSamples = 0;
  let liveSendInFlight = false;
  let liveFlushTimer = null;
  let livePollTimer = null;
  let livePollInFlight = false;
  let liveOutputCtx = null;
  let liveNextPlayTime = 0;
  let liveActiveSources = [];
  let liveSpeakingTimer = null;
  let activeForkCardKey = null;
  let activeSeedCardKey = null;
  let confirmDeleteSlug = null;
  let inspectingFile = null; // { path, name, writable, content, savedContent, editMode }
  let toastTimer = null;

  const viewRoot = document.getElementById('view-root');
  const headerSub = document.getElementById('header-sub');
  const toastEl = document.getElementById('toast');

  function el(tag, opts, children) {
    const node = document.createElement(tag);
    if (opts) {
      if (opts.className) node.className = opts.className;
      if (opts.id) node.id = opts.id;
      if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
      if (opts.type) node.type = opts.type;
      if (opts.placeholder !== undefined) node.placeholder = String(opts.placeholder);
      if (opts.value !== undefined) node.value = String(opts.value);
      if (opts.title !== undefined) node.title = String(opts.title);
      if (opts.src !== undefined) node.src = String(opts.src);
      if (opts.alt !== undefined) node.alt = String(opts.alt);
      if (opts.checked !== undefined) node.checked = Boolean(opts.checked);
      if (opts.readOnly !== undefined) node.readOnly = Boolean(opts.readOnly);
      Object.entries(opts).forEach(([k, v]) => {
        if (v !== undefined && v !== null && (k.startsWith('data-') || k.startsWith('aria-'))) {
          node.setAttribute(k, String(v));
        }
      });
      if (opts.style) {
        Object.entries(opts.style).forEach(([k, v]) => {
          node.style[k] = v;
        });
      }
      if (typeof opts.onClick === 'function') node.addEventListener('click', opts.onClick);
      if (typeof opts.onChange === 'function') node.addEventListener('change', opts.onChange);
    }
    if (Array.isArray(children)) {
      children.forEach((c) => {
        if (c === null || c === undefined || c === false) return;
        node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
      });
    }
    return node;
  }

  function showToast(msg) {
    toastEl.textContent = String(msg || '');
    toastEl.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 2600);
  }

  async function apiGet(url) {
    const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
    const res = await fn(url, { method: 'GET' });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async function apiPost(url, bodyObj) {
    const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
    const res = await fn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj || {}),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {}
    if (!res.ok || (parsed && parsed.ok === false && parsed.error)) {
      throw new Error((parsed && parsed.error) || text || 'Request failed');
    }
    return parsed || { ok: true };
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
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function dispatchPrompt(promptText, title) {
    try {
      if (window.sidecar && window.sidecar.agent) {
        if (window.sidecar.conversationId) {
          await window.sidecar.agent.sendMessage(promptText);
          showToast('Sent ' + (title || 'prompt') + ' to active conversation');
        } else {
          const created = await window.sidecar.agent.startConversation(promptText, title || 'Skills');
          if (created && created.conversationId && window.sidecar.ui && window.sidecar.ui.toggleConversation) {
            window.sidecar.ui.toggleConversation(created.conversationId);
          }
          showToast('Started conversation for ' + (title || 'skill'));
        }
        return;
      }
      if (await copyTextSafe(promptText)) {
        showToast('Copied prompt to clipboard');
      }
    } catch (err) {
      showToast('Could not send prompt: ' + err.message);
    }
  }

  function makeAnimatedEmoji(code, fallbackGlyph, altText) {
    const img = el('img', {
      className: 'ai-noto-emoji fallback-pulse',
      alt: altText || fallbackGlyph || '',
      src: '/api/emoji-png?code=' + encodeURIComponent(code),
    });
    img.addEventListener('error', () => {
      if (img.parentNode) {
        img.parentNode.insertBefore(document.createTextNode(fallbackGlyph || ''), img);
        img.parentNode.removeChild(img);
      }
    });
    return img;
  }

  function makeWaveSvg() {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 1200 24');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '18');
    svg.style.display = 'block';
    const pathEl = document.createElementNS(SVG_NS, 'path');
    let d = 'M0,12 ';
    for (let x = 0; x < 1200; x += 40) {
      d += 'Q' + (x + 10) + ',2 ' + (x + 20) + ',12 T' + (x + 40) + ',12 ';
    }
    d += 'L1200,24 L0,24 Z';
    pathEl.setAttribute('d', d);
    pathEl.setAttribute('fill', 'currentColor');
    svg.appendChild(pathEl);
    return svg;
  }

  function makeToggleSwitch(checked, titleText, onToggle) {
    const btn = el('button', {
      type: 'button',
      className: 'agy-switch' + (checked ? ' on' : ''),
      title: titleText || (checked ? 'Enabled (click to pause)' : 'Paused (click to enable)'),
      onClick: (ev) => {
        ev.stopPropagation();
        onToggle(!checked);
      },
    }, [el('span', { className: 'agy-switch-knob' })]);
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-checked', checked ? 'true' : 'false');
    return btn;
  }

  async function openSkillFileModal(filePath, startEdit) {
    try {
      const data = await apiGet('/api/file?path=' + encodeURIComponent(filePath));
      inspectingFile = {
        path: data.path,
        name: data.name,
        writable: Boolean(data.writable),
        content: data.content || '',
        savedContent: data.content || '',
        editMode: Boolean(startEdit && data.writable),
      };
      render();
    } catch (err) {
      showToast('Unable to read SKILL.md: ' + err.message);
    }
  }

  function buildNewSkillDrawer() {
    if (!showCreateSkillDrawer) return null;
    const slugIn = el('input', {
      type: 'text',
      className: 'form-input',
      id: 'new-skill-slug',
      placeholder: 'e.g. weekly-kpi-audit',
    });
    const titleIn = el('input', {
      type: 'text',
      className: 'form-input',
      id: 'new-skill-title',
      placeholder: 'e.g. Weekly KPI & Grant Audit',
    });
    const descIn = el('input', {
      type: 'text',
      className: 'form-input',
      id: 'new-skill-desc',
      placeholder: '1-sentence description of when Antigravity should use this personal skill...',
    });
    const bodyIn = el('textarea', {
      className: 'seed-edit-textarea',
      id: 'new-skill-body',
      placeholder: 'Markdown instructions, checklist steps, or output template for your personal skill...',
      style: { minHeight: '95px' },
    });

    return el('div', { className: 'card', style: { marginBottom: '16px', border: '1px solid var(--tv-accent)' } }, [
      el('div', { className: 'card-header' }, [
        el('h3', { className: 'card-title', text: '+ Create a Protected Personal Skill (~/.gemini/config/skills/)' }),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: 'Close',
          onClick: () => {
            showCreateSkillDrawer = false;
            render();
          },
        }),
      ]),
      el('p', {
        className: 'muted',
        style: { marginTop: '0', marginBottom: '10px' },
        text: 'Personal skills live in ~/.gemini/config/skills/ — 100% zero-footprint, immediately available via /command, and never overwritten by plugin updates.',
      }),
      el('div', { className: 'fork-grid-2', style: { marginBottom: '8px' } }, [
        el('div', {}, [el('label', { className: 'fork-field-label', text: 'Slash Command Slug' }), slugIn]),
        el('div', {}, [el('label', { className: 'fork-field-label', text: 'Display Title' }), titleIn]),
      ]),
      el('div', { style: { marginBottom: '8px' } }, [
        el('label', { className: 'fork-field-label', text: 'Trigger Description (YAML Frontmatter)' }),
        descIn,
      ]),
      el('div', { style: { marginBottom: '10px' } }, [
        el('label', { className: 'fork-field-label', text: 'Skill Instructions (Markdown)' }),
        bodyIn,
      ]),
      el('div', { className: 'topbar-actions' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          id: 'btn-submit-new-skill',
          text: 'Create Personal Skill',
          onClick: async () => {
            try {
              const res = await apiPost('/api/skills/create', {
                slug: slugIn.value,
                title: titleIn.value,
                description: descIn.value,
                instructions: bodyIn.value,
              });
              showCreateSkillDrawer = false;
              skillsCategory = 'my-skills';
              await loadState();
              showToast('Created personal skill ' + res.command + '!');
            } catch (err) {
              showToast(err.message);
            }
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: 'Ask AI to Draft Skill Instead →',
          onClick: () => {
            const topic = titleIn.value.trim() || slugIn.value.trim() || 'my recurring weekly workflow';
            dispatchPrompt(
              'Help me author a clean, reusable personal SKILL.md inside ~/.gemini/config/skills/ for "' +
                topic +
                '" with clear YAML frontmatter and deterministic step-by-step instructions.',
              'Author Personal Skill'
            );
          },
        }),
      ]),
    ]);
  }

  function makeClawyBearImg(altText, extraClass) {
    const img = el('img', {
      className: extraClass || 'clawy-bear-img',
      src: (appState && appState.clawyMascotDataUri) || '/api/clawy-mascot',
      alt: altText || 'Clawy Bear',
    });
    img.addEventListener('error', () => {
      if (img.parentNode) {
        img.parentNode.insertBefore(document.createTextNode('\uD83D\uDC3B'), img);
        img.parentNode.removeChild(img);
      }
    });
    return img;
  }

  function runClawySkillAssistant(rawQuery) {
    const q = String(rawQuery || '').trim();
    clawyInputText = q;
    if (!q) {
      clawyResponse = null;
      render();
      return;
    }
    const lower = q.toLowerCase();

    // 1. Google Workspace / Connectors question -> guide directly to built-in Customizations
    if (
      /\b(google\s+workspace|google\s+docs|google\s+sheets|google\s+slides|google\s+drive|google\s+calendar|gmail|connector|connectors|ge\s+hub|customizations|marketplace)\b/.test(
        lower
      )
    ) {
      clawyResponse = {
        mode: 'workspace',
        query: q,
        message:
          'Connect Google Docs, Sheets, Slides, Drive, Calendar, and Gmail right inside Antigravity: open Customizations in the left sidebar → Marketplace → Google Workspace, then click + next to each app.',
        matches: [],
      };
      render();
      return;
    }

    // 2. Active chats / general conversation triage -> direct 1-click chat launch
    if (/\b(active\s+chats?|my\s+chats?|conversations?|what\s+needs\s+my\s+attention|my\s+agents?)\b/.test(lower)) {
      clawyResponse = {
        mode: 'chat',
        query: q,
        message: 'Ready to run this directly in Antigravity chat with your workspace context:',
        promptToSend: '/daily-brief ' + q,
        matches: [],
      };
      render();
      return;
    }

    // 3. Smart local skill matching across suite + personal skills with Public Sector domain synonyms
    const synonymMap = {
      foia: ['foia', 'public', 'records', 'redaction', '29b', 'vaughn'],
      redact: ['redaction', 'foia', 'pii', 'ssn', 'public-records-redaction'],
      dashboard: ['dashboard', 'kpi', 'agy-dashboard', 'chart', 'tracker'],
      slide: ['slides', 'deck', 'presentation', 'briefing'],
      deck: ['slides', 'deck', 'presentation'],
      flyer: ['doc-design', 'flyer', 'memo', 'notice', 'pdf'],
      memo: ['doc-design', 'memo', 'plain-language', 'my-voice'],
      contract: ['legal-procurement-review', 'redline', 'sow', 'rfp', '5a-3'],
      rfp: ['rfp-vendor-evaluation', 'bid', 'vendor', 'procurement'],
      grant: ['expense-auditor', '2 cfr', 'agy-dashboard', 'policy-program-audit'],
      expense: ['expense-auditor', 'voucher', 'receipt', 'ledger', '2 cfr'],
      paystub: ['document-intake-cleanup-and-validation', 'income', 'intake', 'lease'],
      boil: ['plain-language-notice-generator', 'advisory', 'notice'],
      statute: ['policy-and-statute-assistant', 'cfr', 'regulation', 'snap'],
      policy: ['policy-program-audit', 'policy-and-statute-assistant', 'bill', 'rule'],
      email: ['inbox-triage', 'my-voice', 'followup-plan', 'daily-brief'],
      reply: ['my-voice', 'followup-plan', 'no-ai-slop'],
      meeting: ['meeting-prep', 'meeting-notes', 'swarm-prep'],
      slop: ['no-ai-slop', 'outbound-scrub'],
      scrub: ['outbound-scrub', 'security-audit', 'pii'],
      sql: ['bigquery-architect', 'bigquery'],
      cloud: ['deploy-cloudrun', 'find-cloud-skill', 'security-audit', 'iam-secret-hygiene'],
      refactor: ['modernize-refactor', 'legacy'],
      security: ['security-audit', 'iam-secret-hygiene', 'owasp'],
      token: ['token-usage', 'orchestrator-guide', 'model-guide'],
      claude: ['model-guide', 'orchestrator-guide'],
      model: ['model-guide', 'orchestrator-guide'],
      memory: ['memory', 'agy-onboard', 'weekly-impact'],
      swarm: ['swarm-prep', 'deep-research', 'weekly-impact'],
      research: ['deep-research', 'swarm-prep', 'policy-and-statute-assistant'],
      investigate: ['deep-research', 'swarm-prep'],
      survey: ['deep-research', 'policy-program-audit'],
      website: ['gemini-frontend-design', 'agy-dashboard', 'slides'],
      frontend: ['gemini-frontend-design', 'ui', 'web', 'css', 'design'],
      webpage: ['gemini-frontend-design', 'doc-design'],
      landing: ['gemini-frontend-design'],
      spreadsheet: ['agy-sheets-pro', 'xlsx', 'sheets', 'budget', 'formula'],
      excel: ['agy-sheets-pro', 'xlsx', 'csv', 'formula'],
      xlsx: ['agy-sheets-pro', 'excel', 'sheets', 'csv'],
      sheets: ['agy-sheets-pro', 'excel', 'budget'],
      budget: ['agy-sheets-pro', 'expense-auditor', 'agy-dashboard'],
      formula: ['agy-sheets-pro', 'audit', 'variance'],
      variance: ['agy-sheets-pro', 'budget'],
    };

    const rawTokens = lower
      .replace(/[^a-z0-9/_-]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !new Set(['the', 'and', 'for', 'with', 'how', 'can', 'what', 'which', 'help', 'helps', 'skill', 'skills', 'need', 'want', 'this', 'that', 'from']).has(t));

    const expandedTokens = new Set(rawTokens);
    rawTokens.forEach((tok) => {
      Object.keys(synonymMap).forEach((k) => {
        if (tok.includes(k) || k.includes(tok)) {
          synonymMap[k].forEach((syn) => expandedTokens.add(syn));
        }
      });
    });

    const allCats = (appState && appState.categories) || [];
    const pool = [];
    allCats.forEach((c) => {
      if (c.scope === 'other') return;
      (c.skills || []).forEach((s) => pool.push({ ...s, categoryLabel: c.chipLabel || c.categoryLabel }));
    });

    const scored = pool
      .map((s) => {
        const hay = [s.id, s.command, s.title, s.subtitle, s.badge, s.seedPrompt, s.categoryLabel]
          .join(' ')
          .toLowerCase();
        let score = 0;
        if (hay.includes(lower)) score += 10;
        expandedTokens.forEach((tok) => {
          if (String(s.id || '').toLowerCase().includes(tok) || String(s.command || '').toLowerCase().includes(tok)) {
            score += 5;
          } else if (String(s.title || '').toLowerCase().includes(tok)) {
            score += 3;
          } else if (hay.includes(tok)) {
            score += 1;
          }
        });
        return { skill: s, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    if (scored.length > 0) {
      clawyResponse = {
        mode: 'matches',
        query: q,
        message:
          'Here ' +
          (scored.length === 1 ? 'is the best Antigravity skill' : 'are the top ' + scored.length + ' Antigravity skills') +
          ' for "' +
          q +
          '":',
        matches: scored.map((x) => x.skill),
      };
    } else {
      clawyResponse = {
        mode: 'chat',
        query: q,
        message: 'No exact skill keyword matched — launch this straight into an Antigravity conversation:',
        promptToSend: q,
        matches: [],
      };
    }
    render();
  }

  function makeSvgEl(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    }
    return node;
  }

  function makeMicSvg() {
    const svg = makeSvgEl('svg', {
      width: 14,
      height: 14,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(makeSvgEl('path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }));
    svg.appendChild(makeSvgEl('path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }));
    svg.appendChild(makeSvgEl('line', { x1: 12, y1: 19, x2: 12, y2: 22 }));
    return svg;
  }

  function makeStopSvg() {
    const svg = makeSvgEl('svg', {
      width: 12,
      height: 12,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
    });
    svg.appendChild(makeSvgEl('rect', { x: 5, y: 5, width: 14, height: 14, rx: 3 }));
    return svg;
  }

  function formatVoiceTimer(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const mm = Math.floor(s / 60);
    const ss = String(s % 60).padStart(2, '0');
    return mm + ':' + ss;
  }

  function hasMediaRecorderApi() {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') &&
      typeof window.MediaRecorder === 'function'
    );
  }

  function updateClawyVoiceTimerDom() {
    const timerEl = document.getElementById('clawy-voice-timer');
    if (timerEl && clawyVoiceState === 'recording') {
      timerEl.textContent = 'Stop · ' + formatVoiceTimer(clawyVoiceElapsedSec);
    }
  }

  function teardownMicMeter() {
    if (clawyMeterRaf) {
      cancelAnimationFrame(clawyMeterRaf);
      clawyMeterRaf = 0;
    }
    clawyMeterAnalyser = null;
    if (clawyMeterCtx) {
      try {
        clawyMeterCtx.close();
      } catch {}
      clawyMeterCtx = null;
    }
    if (clawyRecordTimer) {
      clearInterval(clawyRecordTimer);
      clawyRecordTimer = null;
    }
    if (clawyMediaStream) {
      try {
        clawyMediaStream.getTracks().forEach((t) => t.stop());
      } catch {}
      clawyMediaStream = null;
    }
  }

  function startMicMeter(stream) {
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      clawyMeterCtx = new AudioCtor();
      const src = clawyMeterCtx.createMediaStreamSource(stream);
      clawyMeterAnalyser = clawyMeterCtx.createAnalyser();
      clawyMeterAnalyser.fftSize = 64;
      src.connect(clawyMeterAnalyser);
      const bins = new Uint8Array(clawyMeterAnalyser.frequencyBinCount);
      const weights = [0.65, 0.95, 1.0, 0.9, 0.6];
      const tick = () => {
        if (!clawyMeterAnalyser || clawyVoiceState !== 'recording') return;
        clawyMeterAnalyser.getByteTimeDomainData(bins);
        let peak = 0;
        for (let i = 0; i < bins.length; i++) {
          const v = Math.abs(bins[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        const level = Math.min(1, peak * 3.4);
        const bars = document.querySelectorAll('#clawy-voice-meter .clawy-voice-meter-bar');
        bars.forEach((bar, idx) => {
          const pct = Math.max(18, Math.round((0.18 + level * 0.82 * weights[idx % weights.length]) * 100));
          bar.style.height = pct + '%';
        });
        clawyMeterRaf = requestAnimationFrame(tick);
      };
      clawyMeterRaf = requestAnimationFrame(tick);
    } catch {}
  }

  function stopClawyVoiceSession(cancelOnly) {
    if (clawyMediaRecorder && clawyMediaRecorder.state !== 'inactive') {
      clawyRecordCancel = Boolean(cancelOnly);
      try {
        clawyMediaRecorder.stop();
      } catch {}
    } else {
      teardownMicMeter();
    }
    if (cancelOnly) {
      clawyVoiceState = 'idle';
      clawyVoiceElapsedSec = 0;
      clawyVoiceStatus = '';
      clawyVoiceIsError = false;
    }
  }

  function pickRecorderMimeType() {
    if (typeof window.MediaRecorder !== 'function' || typeof window.MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/ogg',
      'audio/mp4',
    ];
    for (let i = 0; i < candidates.length; i++) {
      if (window.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read recorded audio'));
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.readAsDataURL(blob);
    });
  }

  async function finalizeVoiceNoteBlob(blob, mimeType, durationSec) {
    if (!blob || blob.size < 64) {
      clawyVoiceState = 'idle';
      clawyVoiceIsError = true;
      clawyVoiceStatus = 'Recording was too short — click Talk, speak for at least 1 second, then click Stop.';
      render();
      return;
    }
    clawyVoiceState = 'saving';
    clawyVoiceIsError = false;
    clawyVoiceStatus = 'Saving voice note and handing it to Gemini in Antigravity Chat...';
    render();
    try {
      const audioBase64 = await blobToBase64(blob);
      const saved = await apiPost('/api/clawy/voice-note', {
        audioBase64,
        mimeType: mimeType || blob.type || 'audio/webm',
      });
      const prompt =
        'Listen to my voice request saved at `' +
        saved.path +
        '` using read_file. First summarize what I asked in one short sentence, then handle it directly (or match and run the best installed Antigravity skill if one applies).';
      const kb = Math.max(1, Math.round((saved.bytes || blob.size) / 1024));
      clawyVoiceState = 'idle';
      clawyVoiceElapsedSec = 0;
      clawyVoiceIsError = false;
      clawyVoiceStatus = 'Sent ' + formatVoiceTimer(durationSec) + ' voice note (' + kb + ' KB) to Antigravity Chat — auto-deletes after 24h.';
      clawyResponse = {
        mode: 'voice_note',
        query: 'Voice note (' + formatVoiceTimer(durationSec) + ', ' + kb + ' KB)',
        message: 'Saved voice note (' + kb + ' KB) locally and sent to Gemini via your Antigravity subscription (zero API key or Vertex AI setup):',
        voicePath: saved.path,
        promptToSend: prompt,
        matches: [],
      };
      render();
      await dispatchPrompt(prompt, 'Clawy Voice Note');
    } catch (err) {
      clawyVoiceState = 'idle';
      clawyVoiceElapsedSec = 0;
      clawyVoiceIsError = true;
      clawyVoiceStatus = 'Could not save voice note: ' + (err && err.message ? err.message : String(err));
      render();
    }
  }

  async function startVoiceNoteRecording() {
    if (!hasMediaRecorderApi()) {
      clawyVoiceState = 'idle';
      clawyVoiceIsError = true;
      clawyVoiceStatus = 'Microphone recording is unavailable in this window. Type your question above instead.';
      render();
      return;
    }
    clawyRecordCancel = false;
    clawyMediaChunks = [];
    clawyVoiceElapsedSec = 0;
    clawyVoiceIsError = false;
    clawyVoiceStatus = 'Requesting microphone access...';
    clawyVoiceState = 'recording';
    render();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (clawyRecordCancel) {
        stream.getTracks().forEach((t) => t.stop());
        clawyVoiceState = 'idle';
        render();
        return;
      }
      clawyMediaStream = stream;
      const chosenMime = pickRecorderMimeType();
      clawyRecordMime = chosenMime || 'audio/webm';
      const recOpts = chosenMime ? { mimeType: chosenMime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 };
      let recorder;
      try {
        recorder = new window.MediaRecorder(stream, recOpts);
      } catch {
        recorder = chosenMime ? new window.MediaRecorder(stream, { mimeType: chosenMime }) : new window.MediaRecorder(stream);
      }
      clawyMediaRecorder = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev && ev.data && ev.data.size > 0) clawyMediaChunks.push(ev.data);
      };
      recorder.onstop = () => {
        const wasCancelled = clawyRecordCancel;
        const duration = clawyVoiceElapsedSec || 1;
        const mime = (recorder && recorder.mimeType) || clawyRecordMime || 'audio/webm';
        const chunks = clawyMediaChunks.slice();
        clawyMediaChunks = [];
        clawyMediaRecorder = null;
        teardownMicMeter();
        if (wasCancelled) {
          clawyVoiceState = 'idle';
          clawyVoiceElapsedSec = 0;
          render();
          return;
        }
        const blob = new Blob(chunks, { type: mime });
        finalizeVoiceNoteBlob(blob, mime, duration);
      };
      recorder.onerror = (ev) => {
        teardownMicMeter();
        clawyMediaRecorder = null;
        clawyVoiceState = 'idle';
        clawyVoiceIsError = true;
        clawyVoiceStatus = 'Microphone recording error: ' + (ev && ev.error && ev.error.message ? ev.error.message : 'unknown error');
        render();
      };
      clawyVoiceStatus = 'Recording voice note (max 60s) — click Stop to send directly to Gemini in Antigravity Chat.';
      recorder.start(250);
      startMicMeter(stream);
      clawyRecordTimer = setInterval(() => {
        clawyVoiceElapsedSec += 1;
        updateClawyVoiceTimerDom();
        if (clawyVoiceElapsedSec >= MAX_VOICE_SECONDS) {
          stopClawyVoiceSession(false);
        }
      }, 1000);
      render();
    } catch (err) {
      teardownMicMeter();
      clawyVoiceState = 'idle';
      clawyVoiceIsError = true;
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        clawyVoiceStatus = 'Microphone permission was blocked. Allow microphone access in your OS/browser settings and retry.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        clawyVoiceStatus = 'No microphone detected on this device.';
      } else {
        clawyVoiceStatus = 'Could not open microphone: ' + (err && err.message ? err.message : String(err));
      }
      render();
    }
  }

  function makeLiveSparkSvg() {
    const svg = makeSvgEl('svg', {
      width: 17,
      height: 17,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(makeSvgEl('line', { x1: 3, y1: 11, x2: 3, y2: 15 }));
    svg.appendChild(makeSvgEl('line', { x1: 7.5, y1: 7, x2: 7.5, y2: 19 }));
    svg.appendChild(makeSvgEl('line', { x1: 12, y1: 10, x2: 12, y2: 16 }));
    const star = makeSvgEl('path', {
      d: 'M17.5 3.5L18.6 6.4L21.5 7.5L18.6 8.6L17.5 11.5L16.4 8.6L13.5 7.5L16.4 6.4L17.5 3.5Z',
      fill: 'currentColor',
      stroke: 'none',
    });
    svg.appendChild(star);
    return svg;
  }

  function makeGearSvg() {
    const svg = makeSvgEl('svg', {
      width: 14,
      height: 14,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(makeSvgEl('circle', { cx: 12, cy: 12, r: 3 }));
    svg.appendChild(
      makeSvgEl('path', {
        d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .66.26 1.3.73 1.77.47.47 1.11.73 1.77.73H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
      })
    );
    return svg;
  }

  function makeMuteSvg(muted) {
    const svg = makeSvgEl('svg', {
      width: 13,
      height: 13,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.1,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    if (muted) {
      svg.appendChild(makeSvgEl('line', { x1: 2, y1: 2, x2: 22, y2: 22 }));
      svg.appendChild(makeSvgEl('path', { d: 'M18.89 13.23A7.12 7.12 0 0 0 19 12v-2' }));
      svg.appendChild(makeSvgEl('path', { d: 'M5 10v2a7 7 0 0 0 12 5' }));
      svg.appendChild(makeSvgEl('path', { d: 'M15 9.34V5a3 3 0 0 0-5.68-1.33' }));
      svg.appendChild(makeSvgEl('path', { d: 'M9 9v3a3 3 0 0 0 5.12 2.12' }));
      svg.appendChild(makeSvgEl('line', { x1: 12, y1: 19, x2: 12, y2: 22 }));
    } else {
      svg.appendChild(makeSvgEl('path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }));
      svg.appendChild(makeSvgEl('path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }));
      svg.appendChild(makeSvgEl('line', { x1: 12, y1: 19, x2: 12, y2: 22 }));
    }
    return svg;
  }

  function downsampleFloat32ToInt16(float32, inputRate, targetRate) {
    if (!float32 || float32.length === 0) return new Int16Array(0);
    if (inputRate === targetRate) {
      const out = new Int16Array(float32.length);
      for (let i = 0; i < float32.length; i++) {
        const s = Math.max(-1, Math.min(1, float32[i]));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      return out;
    }
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    const out = new Int16Array(outLen);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < outLen) {
      const nextOffsetBuffer = Math.min(float32.length, Math.round((offsetResult + 1) * ratio));
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
        accum += float32[i];
        count++;
      }
      const avg = count > 0 ? accum / count : 0;
      const clamped = Math.max(-1, Math.min(1, avg));
      out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return out;
  }

  function int16ToBase64(int16Arr) {
    const bytes = new Uint8Array(int16Arr.buffer, int16Arr.byteOffset, int16Arr.byteLength);
    let bin = '';
    const step = 0x4000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return window.btoa(bin);
  }

  function updateLiveMeterBars(level, isSpeaker) {
    const meter = document.getElementById('clawy-live-meter');
    if (!meter) return;
    if (isSpeaker) meter.classList.add('speaking');
    else if (!liveSpeaking) meter.classList.remove('speaking');
    const weights = [0.55, 0.9, 1.0, 0.85, 0.5];
    const bars = meter.querySelectorAll('.clawy-live-meter-bar');
    bars.forEach((b, i) => {
      const pct = Math.max(18, Math.round((0.18 + Math.min(1, level) * 0.82 * weights[i % weights.length]) * 100));
      b.style.height = pct + '%';
    });
  }

  function updateLiveTranscriptDom() {
    const uEl = document.getElementById('clawy-live-user-tx');
    if (uEl) {
      uEl.textContent = liveUserTranscript;
      if (uEl.parentElement) uEl.parentElement.style.display = liveUserTranscript ? '' : 'none';
    }
    const mEl = document.getElementById('clawy-live-model-tx');
    if (mEl) {
      mEl.textContent = liveModelTranscript;
      if (mEl.parentElement) mEl.parentElement.style.display = liveModelTranscript ? '' : 'none';
    }
    const box = document.getElementById('clawy-live-tx-wrap');
    if (box) box.style.display = liveUserTranscript || liveModelTranscript ? '' : 'none';
  }

  function updateLiveStateLabelDom() {
    const lbl = document.getElementById('clawy-live-state-label');
    const dot = document.getElementById('clawy-live-dot');
    if (!lbl || !dot || liveState !== 'live') return;
    if (liveMuted) {
      lbl.textContent = 'Muted · speak disabled';
      dot.className = 'clawy-live-dot';
    } else if (liveSpeaking) {
      lbl.textContent = 'Clawy speaking (talk anytime to interrupt)';
      dot.className = 'clawy-live-dot speaking';
    } else {
      lbl.textContent = 'Live · Listening...';
      dot.className = 'clawy-live-dot';
    }
  }

  function clearLivePlayback() {
    for (let i = 0; i < liveActiveSources.length; i++) {
      try {
        liveActiveSources[i].stop();
      } catch {}
    }
    liveActiveSources = [];
    if (liveOutputCtx) {
      liveNextPlayTime = liveOutputCtx.currentTime;
    } else {
      liveNextPlayTime = 0;
    }
    liveSpeaking = false;
    if (liveSpeakingTimer) {
      clearTimeout(liveSpeakingTimer);
      liveSpeakingTimer = null;
    }
    updateLiveStateLabelDom();
  }

  function ensureLiveOutputContext() {
    if (liveOutputCtx) {
      if (liveOutputCtx.state === 'suspended') {
        liveOutputCtx.resume().catch(() => {});
      }
      return liveOutputCtx;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      liveOutputCtx = new AudioCtor({ sampleRate: 24000 });
    } catch {
      liveOutputCtx = new AudioCtor();
    }
    liveNextPlayTime = liveOutputCtx.currentTime;
    return liveOutputCtx;
  }

  function enqueuePcm24Playback(b64, sampleRate) {
    const ctx = ensureLiveOutputContext();
    if (!ctx || !b64) return;
    try {
      const bin = window.atob(b64);
      const byteLen = bin.length - (bin.length % 2);
      if (byteLen < 2) return;
      const bytes = new Uint8Array(byteLen);
      for (let i = 0; i < byteLen; i++) bytes[i] = bin.charCodeAt(i);
      const view = new DataView(bytes.buffer);
      const samples = byteLen / 2;
      const rate = Number(sampleRate) || 24000;
      const buf = ctx.createBuffer(1, samples, rate);
      const ch = buf.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < samples; i++) {
        const v = view.getInt16(i * 2, true) / 32768;
        ch[i] = v;
        const av = Math.abs(v);
        if (av > peak) peak = av;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const now = ctx.currentTime;
      if (liveNextPlayTime < now + 0.015) liveNextPlayTime = now + 0.025;
      src.start(liveNextPlayTime);
      liveNextPlayTime += buf.duration;
      liveActiveSources.push(src);
      src.onended = () => {
        liveActiveSources = liveActiveSources.filter((s) => s !== src);
      };
      liveSpeaking = true;
      updateLiveStateLabelDom();
      updateLiveMeterBars(Math.min(1, peak * 1.9), true);
      if (liveSpeakingTimer) clearTimeout(liveSpeakingTimer);
      const remainMs = Math.max(180, Math.round((liveNextPlayTime - ctx.currentTime) * 1000) + 120);
      liveSpeakingTimer = setTimeout(() => {
        liveSpeaking = false;
        updateLiveStateLabelDom();
        updateLiveMeterBars(0.05, false);
      }, remainMs);
    } catch {}
  }

  function teardownLiveAudio() {
    if (liveFlushTimer) {
      clearInterval(liveFlushTimer);
      liveFlushTimer = null;
    }
    if (livePollTimer) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
    livePollInFlight = false;
    liveSendInFlight = false;
    livePcmChunks = [];
    livePcmSamples = 0;
    if (liveProcessor) {
      try {
        liveProcessor.onaudioprocess = null;
        liveProcessor.disconnect();
      } catch {}
      liveProcessor = null;
    }
    if (liveInputCtx) {
      try {
        liveInputCtx.close();
      } catch {}
      liveInputCtx = null;
    }
    if (liveMicStream) {
      try {
        liveMicStream.getTracks().forEach((t) => t.stop());
      } catch {}
      liveMicStream = null;
    }
    clearLivePlayback();
  }

  async function flushLiveAudioQueue() {
    if (liveState !== 'live' || !liveSessionId || liveSendInFlight || livePcmSamples === 0) return;
    const chunks = livePcmChunks;
    const total = livePcmSamples;
    livePcmChunks = [];
    livePcmSamples = 0;
    const merged = new Int16Array(total);
    let pos = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], pos);
      pos += chunks[i].length;
    }
    const b64 = int16ToBase64(merged);
    liveSendInFlight = true;
    try {
      const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
      const res = await fn('/api/clawy/live/audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: liveSessionId, audioBase64: b64, sampleRate: 16000 }),
      });
      if (res.status === 404) {
        stopClawyLive(true);
        render();
      }
    } catch {
      // Drop transient frame cleanly; poll loop reports real disconnects.
    } finally {
      liveSendInFlight = false;
    }
  }

  async function pollLiveOnce() {
    if (liveState !== 'live' || !liveSessionId || livePollInFlight) return;
    livePollInFlight = true;
    try {
      const data = await apiGet('/api/clawy/live/poll?sessionId=' + encodeURIComponent(liveSessionId));
      if (!data) return;
      let needRender = false;
      const events = Array.isArray(data.events) ? data.events : [];
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (!ev || !ev.type) continue;
        if (ev.type === 'interrupted') {
          clearLivePlayback();
          liveModelTranscript = '';
          updateLiveTranscriptDom();
        } else if (ev.type === 'input_transcript') {
          if (liveModelTranscript) {
            liveUserTranscript = '';
            liveModelTranscript = '';
          }
          liveUserTranscript = (liveUserTranscript + ev.text).slice(-280);
          updateLiveTranscriptDom();
        } else if (ev.type === 'output_transcript') {
          liveModelTranscript = (liveModelTranscript + ev.text).slice(-420);
          updateLiveTranscriptDom();
        } else if (ev.type === 'recommend_skills' && Array.isArray(ev.matches) && ev.matches.length > 0) {
          clawyResponse = {
            mode: 'matches',
            query: ev.query || liveUserTranscript || 'voice request',
            message: 'Clawy matched ' + ev.matches.length + ' skill' + (ev.matches.length === 1 ? '' : 's') + ' live:',
            matches: ev.matches,
          };
          needRender = true;
        } else if (ev.type === 'launch_in_chat' && ev.prompt) {
          clawyResponse = {
            mode: 'live_launched',
            query: ev.skillCommand || 'Antigravity Chat',
            message: 'Clawy launched this task in Antigravity Chat:',
            promptToSend: ev.prompt,
            matches: [],
          };
          needRender = true;
          dispatchPrompt(ev.prompt, ev.skillCommand || 'Clawy Live');
        } else if (ev.type === 'go_away') {
          showToast('Live session nearing 10-min Vertex AI limit — click Live to reconnect.');
        } else if (ev.type === 'closed') {
          const reason = ev.reason || 'Live session ended.';
          teardownLiveAudio();
          liveSessionId = '';
          liveState = 'idle';
          liveErrorText = '';
          showToast(reason);
          needRender = true;
        }
      }
      const chunks = Array.isArray(data.audioChunks) ? data.audioChunks : [];
      for (let i = 0; i < chunks.length; i++) {
        enqueuePcm24Playback(chunks[i].data, chunks[i].sampleRate);
      }
      if (!data.active && liveState === 'live') {
        teardownLiveAudio();
        liveSessionId = '';
        liveState = 'idle';
        needRender = true;
      }
      if (needRender) render();
    } catch {
      // Ignore transient poll errors.
    } finally {
      livePollInFlight = false;
    }
  }

  async function startLiveMicCapture() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Microphone access is unavailable in this window.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    liveMicStream = stream;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) throw new Error('Web Audio API is unavailable in this window.');
    liveInputCtx = new AudioCtor();
    if (liveInputCtx.state === 'suspended') {
      await liveInputCtx.resume().catch(() => {});
    }
    const src = liveInputCtx.createMediaStreamSource(stream);
    // Keep silent sink node so ScriptProcessorNode ticks without echoing mic audio.
    const gain = liveInputCtx.createGain();
    gain.gain.value = 0;
    const proc = liveInputCtx.createScriptProcessor(4096, 1, 1);
    liveProcessor = proc;
    const inRate = liveInputCtx.sampleRate || 48000;
    proc.onaudioprocess = (ev) => {
      if (liveState !== 'live' || liveMuted) return;
      const input = ev.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < input.length; i++) {
        const av = Math.abs(input[i]);
        if (av > peak) peak = av;
      }
      if (!liveSpeaking) {
        updateLiveMeterBars(Math.min(1, peak * 3.8), false);
      }
      const pcm16 = downsampleFloat32ToInt16(input, inRate, 16000);
      if (pcm16.length > 0) {
        livePcmChunks.push(pcm16);
        livePcmSamples += pcm16.length;
        // Cap buffered audio at ~1.5s to stay low-latency.
        while (livePcmSamples > 24000 && livePcmChunks.length > 1) {
          const dropped = livePcmChunks.shift();
          livePcmSamples -= dropped.length;
        }
      }
    };
    src.connect(proc);
    proc.connect(gain);
    gain.connect(liveInputCtx.destination);
    liveFlushTimer = setInterval(flushLiveAudioQueue, 120);
  }

  async function loadLiveCaps() {
    try {
      const res = await apiGet('/api/clawy/live/status');
      if (res && res.ok) liveCaps = res;
    } catch {}
  }

  async function saveLiveSettings(patch) {
    try {
      const res = await apiPost('/api/clawy/live/prefs', patch);
      if (res && res.status) liveCaps = res.status;
      showToast('Saved Vertex AI Live settings');
      render();
    } catch (err) {
      showToast(err && err.message ? err.message : 'Could not save Live settings');
    }
  }

  async function stopClawyLive(silent) {
    const sid = liveSessionId;
    liveSessionId = '';
    liveState = 'idle';
    liveMuted = false;
    liveSpeaking = false;
    teardownLiveAudio();
    if (sid) {
      try {
        const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
        fn('/api/clawy/live/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    }
    if (!silent) {
      showToast('Ended Clawy Live session');
      render();
    }
  }

  async function startClawyLive() {
    if (liveState === 'connecting' || liveState === 'live') return;
    stopClawyVoiceSession(true);
    showClawyDrawer = true;
    showCreateSkillDrawer = false;
    liveState = 'connecting';
    liveErrorText = '';
    liveUserTranscript = '';
    liveModelTranscript = '';
    liveMuted = false;
    // Unlock output AudioContext directly inside the user's click gesture.
    ensureLiveOutputContext();
    render();

    try {
      const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
      const rawRes = await fn('/api/clawy/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const rawText = await rawRes.text().catch(() => '');
      let data = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {}
      if (!data || typeof data !== 'object') {
        const snippet = rawText.trim().replace(/\s+/g, ' ').slice(0, 140);
        data = {
          ok: false,
          code: rawRes.status === 404 ? 'ROUTE_NOT_LOADED' : 'NON_JSON_RESPONSE',
          error:
            rawRes.status === 404
              ? 'Live bridge route not loaded yet (HTTP 404). Toggle the Skills plugin (agy-onboarding) off/on or reload Antigravity once, then click Live again.'
              : 'Live bridge returned HTTP ' + rawRes.status + (snippet ? ': ' + snippet : ' (empty response).'),
        };
      }
      if (!data || !data.ok) {
        const code = data && data.code ? data.code : 'ERROR';
        if (code === 'NO_GCP_AUTH' || code === 'NO_GCP_PROJECT') {
          liveState = 'fallback';
          liveErrorText =
            code === 'NO_GCP_PROJECT'
              ? 'GCP login found, but no default project ID was detected. Pick a project in Settings (\u2699) or send a Voice Note instead.'
              : 'No active GCP login detected for Vertex AI Live. You can use Voice Note below (uses your Antigravity subscription with zero API key).';
          await loadLiveCaps();
        } else {
          liveState = 'error';
          liveErrorText = (data && data.error) || 'Could not start Vertex AI Live session.';
          await loadLiveCaps();
        }
        render();
        return;
      }

      liveSessionId = data.sessionId;
      liveMeta = {
        projectId: data.projectId,
        location: data.location,
        voiceName: data.voiceName,
        model: data.model,
        authSource: data.authSource,
      };
      liveState = 'live';
      try {
        await startLiveMicCapture();
      } catch (micErr) {
        await stopClawyLive(true);
        liveState = 'error';
        const nm = micErr && micErr.name ? micErr.name : '';
        liveErrorText =
          nm === 'NotAllowedError' || nm === 'PermissionDeniedError'
            ? 'Microphone permission was blocked. Allow microphone access in your OS/browser settings and retry.'
            : 'Connected to Vertex AI Live, but could not open microphone: ' + (micErr && micErr.message ? micErr.message : String(micErr));
        render();
        return;
      }
      livePollTimer = setInterval(pollLiveOnce, 90);
      showToast('Clawy Live connected (' + data.projectId + ' · ' + data.voiceName + ')');
      render();
    } catch (err) {
      teardownLiveAudio();
      liveSessionId = '';
      liveState = 'error';
      liveErrorText = 'Could not connect to Vertex AI Live: ' + (err && err.message ? err.message : String(err));
      render();
    }
  }

  function toggleClawyLive() {
    if (liveState === 'live' || liveState === 'connecting') {
      stopClawyLive(false);
    } else {
      startClawyLive();
    }
  }

  function toggleLiveMute() {
    if (liveState !== 'live') return;
    liveMuted = !liveMuted;
    if (liveMuted) {
      livePcmChunks = [];
      livePcmSamples = 0;
    }
    render();
  }

  async function sendClawyLiveText(text) {
    const q = String(text || '').trim();
    if (!q || liveState !== 'live' || !liveSessionId) return;
    clawyInputText = '';
    liveUserTranscript = q;
    liveModelTranscript = '';
    const inputNode = document.getElementById('clawy-ask-input');
    if (inputNode) inputNode.value = '';
    updateLiveTranscriptDom();
    try {
      await apiPost('/api/clawy/live/text', { sessionId: liveSessionId, text: q });
    } catch (err) {
      showToast('Could not send message to Live: ' + (err && err.message ? err.message : String(err)));
    }
  }

  function buildLivePillButton(compact) {
    const isLive = liveState === 'live';
    const isConn = liveState === 'connecting';
    const label = isLive ? 'Stop Live' : isConn ? 'Connecting...' : 'Live';
    const SUI = window.AGYShowcaseUI;
    const icon = !compact && SUI && typeof SUI.buildLiveWaveformIcon === 'function' ? SUI.buildLiveWaveformIcon() : makeLiveSparkSvg();
    const cls = compact
      ? 'clawy-live-pill compact' + (isLive ? ' live' : isConn ? ' connecting' : '')
      : 'btn btn-secondary btn-sm btn-live' + (isLive ? ' is-live' : isConn ? ' is-connecting' : '');
    const btn = el(
      'button',
      {
        type: 'button',
        className: cls,
        id: compact ? 'btn-clawy-live-inline' : 'btn-clawy-live-top',
        'data-cta': compact ? 'skills-clawy-live-inline' : 'skills-clawy-live',
        title: isLive
          ? 'End real-time Vertex AI Gemini Live session'
          : isConn
            ? 'Cancel connecting to Vertex AI Live'
            : 'Start real-time two-way voice with Clawy (Vertex AI Gemini Live — auto-uses your GCP project login)',
        onClick: () => toggleClawyLive(),
      },
      [icon, el('span', { className: 'live-btn-label', text: label })]
    );
    btn.setAttribute('aria-pressed', isLive ? 'true' : 'false');
    return btn;
  }

  function toggleClawyVoice() {
    if (clawyVoiceState === 'saving') return;
    if (clawyVoiceState === 'recording') {
      stopClawyVoiceSession(false);
      return;
    }
    startVoiceNoteRecording();
  }

  window.addEventListener('beforeunload', () => {
    stopClawyVoiceSession(true);
    stopClawyLive(true);
  });

  function buildClawyAssistantDrawer() {
    if (!showClawyDrawer) return null;

    const handleSubmit = (val) => {
      if (liveState === 'live' && liveSessionId) {
        sendClawyLiveText(val);
      } else {
        runClawySkillAssistant(val);
      }
    };

    const inputEl = el('input', {
      type: 'text',
      className: 'form-input',
      id: 'clawy-ask-input',
      value: clawyInputText,
      placeholder:
        liveState === 'live'
          ? 'Speak naturally or type directly into the live Clawy session...'
          : 'Ask Clawy — e.g. "Which skill redacts a FOIA memo?", "Build a KPI dashboard", or "Connect Google Drive"...',
    });
    inputEl.addEventListener('input', () => {
      clawyInputText = inputEl.value;
    });
    inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        handleSubmit(inputEl.value);
      }
    });

    const starters = [
      { label: '\uD83D\uDCC4 Redact a FOIA memo', q: 'Which skill helps redact a FOIA memo?' },
      { label: '\uD83D\uDCCA Build a KPI dashboard', q: 'Build a public sector executive KPI dashboard' },
      { label: '\u2709\uFE0F Draft a reply in my voice', q: 'Draft an email reply in my voice and triage inbox' },
      { label: '\uD83D\uDD0C Connect Google Workspace', q: 'How do I connect Google Workspace Docs Drive Gmail?' },
    ];

    let replyNode = null;
    if (clawyResponse) {
      const r = clawyResponse;
      const children = [el('div', { style: { fontSize: '12.5px', fontWeight: '600' }, text: r.message })];

      if (r.mode === 'workspace') {
        children.push(
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              text: 'Walk Me Through Google Workspace Setup \u2192',
              onClick: () =>
                dispatchPrompt(
                  'Walk me through enabling the built-in Google Workspace connectors (Google Docs, Sheets, Slides, Drive, Calendar, and Gmail) under Customizations -> Marketplace -> Google Workspace in Antigravity.',
                  'Google Workspace Connectors'
                ),
            }),
          ])
        );
      } else if (r.mode === 'matches' && r.matches.length > 0) {
        r.matches.forEach((sk) => {
          children.push(
            el('div', { className: 'clawy-match-row' }, [
              el('div', { className: 'clawy-match-meta' }, [
                el('div', { className: 'clawy-match-title', text: sk.title + ' (' + sk.command + ')' }),
                el('div', { className: 'clawy-match-sub', text: sk.subtitle || sk.categoryLabel }),
              ]),
              el('button', {
                type: 'button',
                className: 'ai-sky-pill',
                text: 'Run ' + sk.command + ' \u2192',
                onClick: () => dispatchPrompt(sk.command + ' ' + r.query, sk.command),
              }),
            ])
          );
        });
        children.push(
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              text: 'Filter Grid to Top Match',
              onClick: () => {
                skillsCategory = 'all';
                skillsSearch = r.matches[0].id;
                render();
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              text: 'Ask in Chat Instead \u2192',
              onClick: () => dispatchPrompt(r.query, 'Ask Clawy'),
            }),
          ])
        );
      } else if (r.mode === 'voice_note') {
        children.push(
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              text: 'Re-send Voice Note to Chat \u2192',
              onClick: () => dispatchPrompt(r.promptToSend, 'Clawy Voice Note'),
            }),
          ])
        );
      } else if (r.mode === 'live_launched') {
        children.push(
          el('div', { className: 'clawy-match-sub', text: r.promptToSend || '' }),
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              text: 'Send Again \u2192',
              onClick: () => dispatchPrompt(r.promptToSend, r.query || 'Clawy Live'),
            }),
          ])
        );
      } else {
        children.push(
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              text: 'Launch in Antigravity Chat \u2192',
              onClick: () => dispatchPrompt(r.promptToSend || r.query, 'Ask Clawy'),
            }),
          ])
        );
      }

      replyNode = el('div', { className: 'clawy-reply-box' }, children);
    }

    let livePanelNode = null;
    if (liveState === 'connecting' || liveState === 'live') {
      const isLive = liveState === 'live';
      const metaLabel = liveMeta
        ? 'Vertex AI · ' + liveMeta.projectId + ' · ' + liveMeta.location + ' · ' + liveMeta.voiceName
        : 'Vertex AI Gemini Live';
      const statusText = !isLive
        ? 'Connecting to Vertex AI Gemini Live...'
        : liveMuted
          ? 'Muted · speak disabled'
          : liveSpeaking
            ? 'Clawy speaking (talk anytime to interrupt)'
            : 'Live · Listening...';
      const controls = [];
      if (isLive) {
        controls.push(
          el(
            'div',
            {
              className: 'clawy-live-meter' + (liveSpeaking ? ' speaking' : '') + (liveMuted ? ' muted' : ''),
              id: 'clawy-live-meter',
            },
            [
              el('span', { className: 'clawy-live-meter-bar' }),
              el('span', { className: 'clawy-live-meter-bar' }),
              el('span', { className: 'clawy-live-meter-bar' }),
              el('span', { className: 'clawy-live-meter-bar' }),
              el('span', { className: 'clawy-live-meter-bar' }),
            ]
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              title: liveMuted ? 'Unmute microphone' : 'Mute microphone',
              onClick: () => toggleLiveMute(),
            },
            [makeMuteSvg(liveMuted), el('span', { style: { marginLeft: '4px' }, text: liveMuted ? 'Unmute' : 'Mute' })]
          )
        );
      }
      controls.push(
        el('button', {
          type: 'button',
          className: 'clawy-voice-cancel-btn',
          text: isLive ? 'End Live' : 'Cancel',
          onClick: () => stopClawyLive(false),
        })
      );

      const txWrap = el(
        'div',
        {
          className: 'clawy-live-transcripts',
          id: 'clawy-live-tx-wrap',
          style: { display: liveUserTranscript || liveModelTranscript ? '' : 'none' },
        },
        [
          el(
            'div',
            { className: 'clawy-live-line', style: { display: liveUserTranscript ? '' : 'none' } },
            [el('strong', { text: 'You' }), el('span', { id: 'clawy-live-user-tx', text: liveUserTranscript })]
          ),
          el(
            'div',
            { className: 'clawy-live-line', style: { display: liveModelTranscript ? '' : 'none' } },
            [el('strong', { text: 'Clawy' }), el('span', { id: 'clawy-live-model-tx', text: liveModelTranscript })]
          ),
        ]
      );

      livePanelNode = el('div', { className: 'clawy-live-panel' + (isLive ? '' : ' connecting') }, [
        el('div', { className: 'clawy-live-top' }, [
          el('div', { className: 'clawy-live-status-wrap' }, [
            el('span', {
              id: 'clawy-live-dot',
              className: 'clawy-live-dot' + (!isLive ? ' connecting' : liveSpeaking ? ' speaking' : ''),
            }),
            el('div', {}, [
              el('div', { id: 'clawy-live-state-label', text: statusText }),
              el('div', { className: 'clawy-live-meta', text: metaLabel }),
            ]),
          ]),
          el('div', { className: 'clawy-live-controls' }, controls),
        ]),
        txWrap,
      ]);
    } else if (liveState === 'fallback' || liveState === 'error') {
      const canRec = hasMediaRecorderApi();
      const isRec = clawyVoiceState === 'recording';
      const isSav = clawyVoiceState === 'saving';
      const actions = [];
      if (canRec) {
        actions.push(
          el(
            'button',
            {
              type: 'button',
              className: 'clawy-voice-btn' + (isRec ? ' recording' : isSav ? ' saving' : ''),
              style: { height: '28px', fontSize: '11.5px', padding: '0 10px' },
              onClick: () => toggleClawyVoice(),
            },
            isRec
              ? [makeStopSvg(), el('span', { id: 'clawy-voice-timer', text: 'Stop · ' + formatVoiceTimer(clawyVoiceElapsedSec) })]
              : [makeMicSvg(), el('span', { text: isSav ? 'Sending...' : 'Send Voice Note Instead' })]
          )
        );
      }
      actions.push(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: 'Connect Google Cloud',
          title: 'Open the step-by-step Google Cloud sign-in guide in chat',
          onClick: () =>
            dispatchPrompt(
              '/connect-google-cloud Quick Google Cloud sign-in (auth and ADC only). Run the single local check and give me the gcloud auth login --update-adc step right away. Do not check MCP servers or downstream cloud services.',
              'Connect Google Cloud'
            ),
        })
      );
      actions.push(
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: 'Dismiss',
          onClick: () => {
            liveState = 'idle';
            liveErrorText = '';
            render();
          },
        })
      );
      livePanelNode = el('div', { className: 'clawy-live-panel ' + liveState }, [
        el('div', { className: 'clawy-live-top' }, [
          el('span', {
            className: 'clawy-voice-status' + (liveState === 'error' ? ' is-error' : ''),
            style: { flex: '1', minWidth: '0' },
            text: liveErrorText,
          }),
          el('div', { className: 'clawy-live-controls' }, actions),
        ]),
      ]);
    }

    let settingsNode = null;
    if (liveShowSettings) {
      const caps = liveCaps || {
        projectId: '',
        projectSource: '',
        location: 'us-central1',
        voiceName: 'Kore',
        model: 'gemini-3.8-live',
        savedProjectOverride: '',
        options: {
          locations: ['us-central1', 'us-east1', 'us-east4', 'us-west1', 'us-south1', 'europe-west1', 'europe-west4'],
          voices: ['Kore', 'Aoede', 'Puck', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Zephyr'],
          models: ['gemini-3.8-live', 'gemini-live-2.5-flash-native-audio'],
        },
      };
      const projInput = el('input', {
        type: 'text',
        value: caps.savedProjectOverride || '',
        placeholder: caps.projectId ? 'Auto: ' + caps.projectId : 'Auto-detect from GCP login',
      });
      projInput.addEventListener('change', () => saveLiveSettings({ projectId: projInput.value.trim() }));

      const makeSelect = (items, selected, key) => {
        const sel = el('select', {});
        (items || []).forEach((item) => {
          const opt = el('option', { value: item, text: item });
          if (item === selected) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => saveLiveSettings({ [key]: sel.value }));
        return sel;
      };

      settingsNode = el('div', { className: 'clawy-live-settings', id: 'clawy-live-settings' }, [
        el('label', {}, [el('span', { text: 'Voice' }), makeSelect(caps.options.voices, caps.voiceName, 'voiceName')]),
        el('label', {}, [el('span', { text: 'Region' }), makeSelect(caps.options.locations, caps.location, 'location')]),
        el('label', {}, [el('span', { text: 'Model' }), makeSelect(caps.options.models, caps.model, 'model')]),
        el('label', {}, [
          el('span', { text: 'GCP Project (optional override)' }),
          projInput,
        ]),
      ]);
    }

    const isRecording = clawyVoiceState === 'recording';
    const isSaving = clawyVoiceState === 'saving';
    let voiceBarNode = null;
    if (isRecording || isSaving || clawyVoiceStatus) {
      const leftNodes = [];
      if (isRecording) {
        leftNodes.push(
          el('div', { className: 'clawy-voice-meter', id: 'clawy-voice-meter' }, [
            el('span', { className: 'clawy-voice-meter-bar' }),
            el('span', { className: 'clawy-voice-meter-bar' }),
            el('span', { className: 'clawy-voice-meter-bar' }),
            el('span', { className: 'clawy-voice-meter-bar' }),
            el('span', { className: 'clawy-voice-meter-bar' }),
          ])
        );
      }
      leftNodes.push(
        el('span', {
          id: 'clawy-voice-status',
          className: 'clawy-voice-status' + (clawyVoiceIsError ? ' is-error' : isRecording || isSaving ? ' is-active' : ''),
          text: clawyVoiceStatus,
        })
      );
      const rightNodes = [];
      if (isRecording) {
        rightNodes.push(
          el('button', {
            type: 'button',
            className: 'clawy-voice-cancel-btn',
            text: 'Cancel',
            onClick: () => {
              stopClawyVoiceSession(true);
              render();
            },
          })
        );
      }
      voiceBarNode = el('div', { className: 'clawy-voice-bar' }, [
        el('div', { className: 'clawy-voice-bar-left' }, leftNodes),
        ...rightNodes,
      ]);
    }

    const gearBtn = el(
      'button',
      {
        type: 'button',
        className: 'clawy-icon-btn' + (liveShowSettings ? ' active' : ''),
        title: 'Vertex AI Live voice, region & project settings (no API key needed)',
        onClick: async () => {
          liveShowSettings = !liveShowSettings;
          if (liveShowSettings) await loadLiveCaps();
          render();
        },
      },
      [makeGearSvg()]
    );
    gearBtn.setAttribute('aria-label', 'Live voice settings');

    return el('div', { className: 'clawy-drawer', id: 'clawy-assistant-drawer' }, [
      el('div', { className: 'clawy-drawer-head' }, [
        el('div', { className: 'clawy-drawer-brand' }, [
          makeClawyBearImg('Clawy'),
          el('div', {}, [
            el('strong', { style: { fontSize: '13.5px' }, text: 'Clawy — Skill & Workspace Assistant' }),
            el('div', {
              className: 'muted',
              style: { fontSize: '11.5px' },
              text: 'Ask in plain English or click Live for real-time two-way voice via Vertex AI (no API key).',
            }),
          ]),
        ]),
        el('div', { className: 'clawy-drawer-head-right' }, [
          gearBtn,
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            text: 'Close \u00D7',
            onClick: () => {
              stopClawyVoiceSession(true);
              stopClawyLive(true);
              showClawyDrawer = false;
              render();
            },
          }),
        ]),
      ]),
      settingsNode,
      livePanelNode,
      el('div', { className: 'clawy-prompt-row' }, [
        inputEl,
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          id: 'btn-clawy-submit',
          text: liveState === 'live' ? 'Send \u2192' : 'Ask Clawy \u2192',
          onClick: () => handleSubmit(inputEl.value),
        }),
        buildLivePillButton(true),
      ]),
      voiceBarNode,
      el(
        'div',
        { className: 'clawy-chip-row' },
        starters.map((st) =>
          el('button', {
            type: 'button',
            className: 'skill-chip',
            text: st.label,
            onClick: () => handleSubmit(st.q),
          })
        )
      ),
      replyNode,
    ]);
  }

  function buildFileInspectorModal() {
    if (!inspectingFile) return null;
    const f = inspectingFile;
    let taRef = null;
    if (f.editMode) {
      taRef = el('textarea', {
        className: 'md-editor',
        value: f.content,
        readOnly: !f.writable,
        style: { minHeight: '340px', width: '100%', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12px' },
      });
      taRef.addEventListener('input', () => {
        f.content = taRef.value;
      });
    }

    return el('div', { className: 'card', style: { marginBottom: '18px', border: '1px solid var(--tv-fg)' } }, [
      el('div', { className: 'card-header' }, [
        el('div', {}, [
          el('strong', { text: f.name }),
          ' ',
          el('span', {
            className: 'badge ' + (f.writable ? 'badge-blue' : 'badge-neutral'),
            text: f.writable ? 'Editable Personal Skill' : 'Read-Only Stock Skill (Click Save My Copy to Customize)',
          }),
        ]),
        el('div', { className: 'topbar-actions' }, [
          f.writable
            ? el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                text: f.editMode ? 'Preview' : 'Edit Markdown',
                onClick: () => {
                  f.editMode = !f.editMode;
                  render();
                },
              })
            : null,
          f.writable && f.editMode
            ? el('button', {
                type: 'button',
                className: 'btn btn-sm',
                text: 'Save SKILL.md',
                onClick: async () => {
                  try {
                    await apiPost('/api/file', { path: f.path, content: f.content });
                    f.savedContent = f.content;
                    f.editMode = false;
                    await loadState();
                    showToast('Saved ' + f.name);
                  } catch (err) {
                    showToast('Save failed: ' + err.message);
                  }
                },
              })
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: 'Close Viewer',
            onClick: () => {
              inspectingFile = null;
              render();
            },
          }),
        ]),
      ]),
      el('div', { className: 'muted', style: { fontSize: '11px', marginBottom: '8px', wordBreak: 'break-all' }, text: f.path }),
      f.editMode && taRef
        ? taRef
        : el('pre', { className: 'skill-md-pre' }, [el('code', { text: f.content })]),
    ]);
  }

  function render() {
    if (!appState) {
      viewRoot.replaceChildren(el('div', { className: 'muted', text: 'Loading Skills...' }));
      return;
    }
    const activeEl = document.activeElement;
    const focusId = activeEl && activeEl.id ? activeEl.id : '';
    const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    const allCategories = appState.categories || [];
    const suiteAndMyCats = allCategories.filter((c) => c.scope !== 'other');
    const otherCats = allCategories.filter((c) => c.scope === 'other');

    const myCat = allCategories.find((c) => c.categoryId === 'my-skills') || { skills: [] };
    const mySkillsCount = (myCat.skills || []).length;

    let suiteSkillsCount = 0;
    let enabledSuiteCount = 0;
    suiteAndMyCats.forEach((c) => {
      if (c.categoryId !== 'my-skills') {
        suiteSkillsCount += (c.skills || []).length;
        enabledSuiteCount += (c.skills || []).filter((s) => s.enabled).length;
      }
    });

    let otherSkillCount = 0;
    otherCats.forEach((c) => {
      otherSkillCount += (c.skills || []).length;
    });

    headerSub.textContent =
      enabledSuiteCount +
      ' of ' +
      suiteSkillsCount +
      ' suite skills enabled \u00B7 ' +
      mySkillsCount +
      ' personal';

    const visibleCategories = showOtherPlugins ? allCategories : suiteAndMyCats;
    const visibleKeys = new Set(visibleCategories.map((c) => c.categoryId || c.plugin));
    if (skillsCategory !== 'all' && !visibleKeys.has(skillsCategory)) {
      skillsCategory = 'all';
    }

    const totalVisibleCount = visibleCategories.reduce((acc, c) => acc + (c.skills || []).length, 0);

    const chipButtons = [
      el('button', {
        type: 'button',
        className: 'skill-chip' + (skillsCategory === 'all' ? ' active' : ''),
        text: 'All (' + totalVisibleCount + ')',
        onClick: () => {
          skillsCategory = 'all';
          render();
        },
      }),
      ...visibleCategories.map((cat) => {
        const key = cat.categoryId || cat.plugin;
        const label = (cat.chipLabel || cat.categoryLabel) + ' (' + (cat.skills || []).length + ')';
        const isMy = cat.categoryId === 'my-skills';
        return el('button', {
          type: 'button',
          className: 'skill-chip' + (isMy ? ' my-skills-chip' : '') + (skillsCategory === key ? ' active' : ''),
          text: label,
          onClick: () => {
            skillsCategory = key;
            render();
          },
        });
      }),
    ];

    if (otherSkillCount > 0) {
      chipButtons.push(
        el('button', {
          type: 'button',
          className: 'skill-chip other-toggle-chip' + (showOtherPlugins ? ' active' : ''),
          text: (showOtherPlugins ? 'Hide Other Installed (' : '+ Other Installed (') + otherSkillCount + ')',
          onClick: () => {
            showOtherPlugins = !showOtherPlugins;
            render();
          },
        })
      );
    }

    const SUI = (typeof window !== 'undefined' && window.AGYShowcaseUI) || null;
    const countBadge = el('span', {
      id: 'skills-count-badge',
      className: 'agy-count-pill',
      text: totalVisibleCount + ' / ' + totalVisibleCount,
    });

    const searchInput = el('input', {
      type: 'search',
      id: 'skills-search-input',
      placeholder: 'Search suite & personal skills by name, /command, or prompt...',
      value: skillsSearch,
    });

    const resultsContainer = el('div', {});

    function buildForkDrawer(skill, cardKey) {
      let currentMode = 'copy';
      const defaultCopySlug = skill.id.endsWith('-my') ? skill.id + '-2' : skill.id + '-my';
      const slugInput = el('input', { type: 'text', className: 'form-input', value: defaultCopySlug });
      const titleInput = el('input', {
        type: 'text',
        className: 'form-input',
        value: skill.title.endsWith('(My Copy)') ? skill.title : skill.title + ' (My Copy)',
      });
      const seedTextarea = el('textarea', {
        className: 'seed-edit-textarea',
        value: String(skill.seedPrompt || '').replace(new RegExp('^/' + skill.id + '\\b'), '/' + defaultCopySlug),
      });
      const replaceCheckbox = el('input', { type: 'checkbox' });

      function syncMode(nextMode) {
        const prev = slugInput.value.trim().replace(/^\/+/, '') || skill.id;
        currentMode = nextMode;
        if (nextMode === 'override') {
          slugInput.value = skill.id;
          slugInput.readOnly = true;
          titleInput.value = skill.title.replace(/\s*\(My Copy\)$/, '') + ' (My Override)';
        } else {
          slugInput.readOnly = false;
          slugInput.value = defaultCopySlug;
          titleInput.value = skill.title.endsWith('(My Copy)') ? skill.title : skill.title + ' (My Copy)';
        }
        seedTextarea.value = seedTextarea.value.replace(
          new RegExp('^/' + prev + '\\b'),
          '/' + slugInput.value.trim().replace(/^\/+/, '')
        );
      }

      const copyRadio = el('input', {
        type: 'radio',
        checked: true,
        onChange: () => {
          if (copyRadio.checked) {
            overrideRadio.checked = false;
            syncMode('copy');
          }
        },
      });
      const overrideRadio = el('input', {
        type: 'radio',
        checked: false,
        onChange: () => {
          if (overrideRadio.checked) {
            copyRadio.checked = false;
            syncMode('override');
          }
        },
      });

      return el('div', { className: 'fork-drawer' }, [
        el('div', { className: 'fork-drawer-title', text: 'Save Protected Copy in ~/.gemini/config/skills/' }),
        el('div', { className: 'fork-radio-group' }, [
          el('label', { className: 'fork-radio-label' }, [
            copyRadio,
            el('span', { text: 'New personal /command (keeps stock ' + skill.command + ' intact)' }),
          ]),
          el('label', { className: 'fork-radio-label' }, [
            overrideRadio,
            el('span', { text: 'Override ' + skill.command + ' (my copy wins priority)' }),
          ]),
        ]),
        el('div', { className: 'fork-grid-2' }, [
          el('div', {}, [el('label', { className: 'fork-field-label', text: 'Slash Command Slug' }), slugInput]),
          el('div', {}, [el('label', { className: 'fork-field-label', text: 'Display Title' }), titleInput]),
        ]),
        el('div', { style: { marginTop: '6px' } }, [
          el('label', { className: 'fork-field-label', text: '1-Click Starter Prompt' }),
          seedTextarea,
        ]),
        el('label', { className: 'fork-radio-label', style: { marginTop: '4px' } }, [
          replaceCheckbox,
          el('span', { text: 'Replace existing managed copy if /command already exists' }),
        ]),
        el('div', { className: 'topbar-actions', style: { marginTop: '8px' } }, [
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Save My Copy',
            onClick: async () => {
              try {
                const res = await apiPost('/api/skills/fork', {
                  sourcePlugin: skill.plugin,
                  sourceSkillId: skill.id,
                  targetSlug: slugInput.value.trim(),
                  mode: currentMode,
                  title: titleInput.value.trim(),
                  subtitle: skill.subtitle,
                  seedPrompt: seedTextarea.value.trim(),
                  overwrite: replaceCheckbox.checked,
                });
                activeForkCardKey = null;
                skillsCategory = 'my-skills';
                await loadState();
                showToast('Saved personal skill ' + res.command);
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: 'Cancel',
            onClick: () => {
              activeForkCardKey = null;
              renderCards();
            },
          }),
        ]),
      ]);
    }

    function buildSeedDrawer(skill) {
      const promptArea = el('textarea', { className: 'seed-edit-textarea', value: skill.seedPrompt || '' });
      return el('div', { className: 'fork-drawer' }, [
        el('div', { className: 'fork-drawer-title', text: 'Customize 1-Click Starter Prompt for ' + skill.command }),
        promptArea,
        el('div', { className: 'topbar-actions', style: { marginTop: '8px' } }, [
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Save Prompt',
            onClick: async () => {
              try {
                await apiPost('/api/skills/save-seed', {
                  skillId: skill.id,
                  seedPrompt: promptArea.value.trim(),
                });
                activeSeedCardKey = null;
                await loadState();
                showToast('Saved custom prompt for ' + skill.command);
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
          skill.hasCustomSeed
            ? el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                text: 'Reset Default',
                onClick: async () => {
                  await apiPost('/api/skills/save-seed', { skillId: skill.id, reset: true });
                  activeSeedCardKey = null;
                  await loadState();
                  showToast('Reset ' + skill.command + ' prompt');
                },
              })
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: 'Cancel',
            onClick: () => {
              activeSeedCardKey = null;
              renderCards();
            },
          }),
        ]),
      ]);
    }

    function renderCards() {
      resultsContainer.replaceChildren();
      const q = (skillsSearch || '').trim().toLowerCase();
      let shownCount = 0;
      let runningIdx = 0;

      const filteredGroups = [];
      let totalInFilter = 0;
      visibleCategories.forEach((cat) => {
        const key = cat.categoryId || cat.plugin;
        if (skillsCategory !== 'all' && skillsCategory !== key) return;

        if (cat.categoryId === 'my-skills' && (cat.skills || []).length === 0 && !q) {
          filteredGroups.push({ cat, key, emptyPersonal: true, matching: [] });
          return;
        }

        const matching = (cat.skills || [])
          .filter((s) => {
            if (!q) return true;
            return (
              String(s.title || '').toLowerCase().includes(q) ||
              String(s.subtitle || '').toLowerCase().includes(q) ||
              String(s.command || '').toLowerCase().includes(q) ||
              String(s.badge || '').toLowerCase().includes(q) ||
              String(s.seedPrompt || '').toLowerCase().includes(q)
            );
          })
          .slice()
          .sort((a, b) => Number(Boolean(b.highlightBadge)) - Number(Boolean(a.highlightBadge)));

        if (matching.length === 0) return;
        totalInFilter += matching.length;
        filteredGroups.push({ cat, key, emptyPersonal: false, matching });
      });

      filteredGroups.forEach(({ cat, key, emptyPersonal, matching }) => {
        if (emptyPersonal) {
          if (skillsCategory === 'my-skills') {
            shownCount += 1;
            resultsContainer.appendChild(
              el('div', { className: 'card' }, [
                el('div', { className: 'card-header' }, [
                  el('h3', { className: 'card-title', text: cat.categoryLabel }),
                  el('button', {
                    type: 'button',
                    className: 'ai-sky-pill',
                    text: '+ Create My First Personal Skill',
                    onClick: () => {
                      showCreateSkillDrawer = true;
                      render();
                    },
                  }),
                ]),
                el('p', {
                  className: 'muted',
                  text: 'Any skill you create with "+ New Skill", fork via "Save My Copy", or add to ~/.gemini/config/skills/ (or .gemini/skills/ in your workspace) appears automatically right here.',
                }),
              ])
            );
          }
          return;
        }

        shownCount += matching.length;
        const theme = SUI ? SUI.getPluginTheme(cat.plugin, key) : { accent: 'blue', label: cat.chipLabel || cat.plugin };
        const accent = theme.accent || 'blue';
        const shortTag = cat.chipLabel || theme.label || cat.categoryLabel;
        const startNum = runningIdx + 1;

        const containerClass = skillsLayout === 'list' ? 'agy-cat-list' : 'agy-cat-grid';
        const cards = matching.map((skill) => {
          runningIdx += 1;
          const cardKey = (skill.plugin || key) + ':' + skill.id;
          const cardNum = SUI ? SUI.formatCardIndex(runningIdx, skillsLayout === 'list' ? totalInFilter : 0) : String(runningIdx).padStart(2, '0');
          const previewKind = SUI ? SUI.pickPreviewKind(skill.id + ' ' + skill.title) : 'skills';
          const previewThumb = SUI ? SUI.buildMiniPreview(previewKind, accent) : null;

          const badges = [];
          if (skill.isPersonalCopy) {
            badges.push(
              el('span', {
                className: 'badge ' + (skill.personalKind === 'workspace' ? 'badge-green' : 'badge-blue'),
                text: skill.badge || '\u2605 Personal Skill',
              })
            );
          } else if (skill.overriddenByPersonal) {
            badges.push(el('span', { className: 'badge badge-amber', text: 'Overridden' }));
          } else {
            if (skill.highlightBadge) {
              badges.push(el('span', { className: 'badge badge-gold', text: skill.highlightBadge }));
            }
            if (skill.hasCustomSeed) {
              badges.push(el('span', { className: 'badge badge-neutral', text: 'Custom Prompt' }));
            }
          }

          const toggleNode =
            skill.plugin !== 'workspace-skills'
              ? (() => {
                  const sw = makeToggleSwitch(skill.enabled !== false, 'Enable or pause ' + skill.command, async (nextVal) => {
                    try {
                      await apiPost('/api/toggle-skill', {
                        plugin: skill.plugin,
                        skill: skill.id,
                        enabled: nextVal,
                      });
                      await loadState();
                      showToast((nextVal ? 'Enabled ' : 'Paused ') + skill.command);
                    } catch (err) {
                      showToast('Toggle failed: ' + err.message);
                    }
                  });
                  sw.setAttribute('data-cta', 'toggle-' + skill.id);
                  return sw;
                })()
              : null;

          const metaRow = el('div', { className: 'agy-cat-meta-row' }, [
            el('span', { className: 'agy-num-badge', text: cardNum }),
            el('span', { className: 'agy-cat-pill' }, [
              el('span', { className: 'agy-cat-dot', 'aria-hidden': 'true' }),
              shortTag,
            ]),
            ...badges,
          ]);

          const titleRow = el('div', { className: 'agy-skill-title-row' }, [
            el('div', { className: 'seed-card-title', text: skill.title }),
            el('div', { className: 'topbar-actions' }, [
              el('span', { className: 'prompt-cmd', text: skill.command }),
              toggleNode,
            ]),
          ]);

          const statRow = el('div', { className: 'agy-cat-stat-row' }, [
            el('div', { className: 'agy-stat-chip' }, [
              el('span', { className: 'agy-stat-val', text: skill.isPersonalCopy ? 'Personal' : cat.scope === 'other' ? 'Installed' : 'Suite' }),
              el('span', { className: 'agy-stat-lbl', text: 'tier' }),
            ]),
            el('div', { className: 'agy-stat-chip' }, [
              el('span', { className: 'agy-stat-val', text: skill.enabled !== false ? 'On' : 'Paused' }),
              el('span', { className: 'agy-stat-lbl', text: 'status' }),
            ]),
          ]);

          const promptBox = el('div', { className: 'prompt-box' }, [
            el('div', { className: 'prompt-box-head' }, [
              el('span', { className: 'prompt-box-label', text: 'Prompt' }),
              el('div', { className: 'topbar-actions' }, [
                el('button', {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  'data-cta': 'copy-prompt-' + skill.id,
                  text: 'Copy',
                  onClick: async () => {
                    if (await copyTextSafe(skill.seedPrompt)) {
                      showToast('Copied ' + skill.command + ' prompt');
                    }
                  },
                }),
                el('button', {
                  type: 'button',
                  className: 'ai-sky-pill',
                  'data-cta': 'try-' + skill.id,
                  text: 'Run \u2192',
                  onClick: () => dispatchPrompt(skill.seedPrompt, skill.command),
                }),
              ]),
            ]),
            el('button', {
              type: 'button',
              className: 'seed-prompt-btn',
              'data-cta': 'inspect-prompt-' + skill.id,
              text: skill.seedPrompt,
              onClick: () => dispatchPrompt(skill.seedPrompt, skill.command),
            }),
          ]);

          const leftBtns = [
            !skill.isPersonalCopy
              ? el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  'data-cta': 'share-' + skill.id,
                  text: 'Save My Copy',
                  onClick: () => {
                    activeSeedCardKey = null;
                    activeForkCardKey = activeForkCardKey === cardKey ? null : cardKey;
                    renderCards();
                  },
                })
              : el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  'data-cta': 'share-' + skill.id,
                  title: 'Run outbound secret/PII scrub check & copy shareable SKILL.md',
                  text: 'Share / Export',
                  onClick: async () => {
                    try {
                      const res = await apiPost('/api/skills/export-safe', { path: skill.skillMdPath });
                      if (!res.clean) {
                        showToast('Export blocked — scrub findings: ' + (res.findings || []).join(', '));
                        return;
                      }
                      if (await copyTextSafe(res.content)) {
                        showToast('Scrub check passed! Copied clean SKILL.md to clipboard.');
                      }
                    } catch (err) {
                      showToast('Export check failed: ' + err.message);
                    }
                  },
                }),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              'data-cta': 'edit-prompt-' + skill.id,
              text: 'Edit Prompt',
              onClick: () => {
                activeForkCardKey = null;
                activeSeedCardKey = activeSeedCardKey === cardKey ? null : cardKey;
                renderCards();
              },
            }),
          ];

          const rightBtns = [];
          if (skill.skillMdPath) {
            rightBtns.push(
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                'data-cta': 'inspect-' + skill.id,
                text: skill.writable ? 'Edit SKILL.md' : 'SKILL.md',
                onClick: () => openSkillFileModal(skill.skillMdPath, Boolean(skill.writable)),
              })
            );
          }
          if (skill.deletableCopy) {
            if (confirmDeleteSlug === skill.id) {
              rightBtns.push(
                el('button', {
                  type: 'button',
                  className: 'btn btn-sm',
                  text: 'Confirm Remove',
                  onClick: async () => {
                    await apiPost('/api/skills/delete-copy', { slug: skill.id });
                    confirmDeleteSlug = null;
                    await loadState();
                    showToast('Removed ' + skill.command);
                  },
                }),
                el('button', {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  text: 'Keep',
                  onClick: () => {
                    confirmDeleteSlug = null;
                    renderCards();
                  },
                })
              );
            } else {
              rightBtns.push(
                el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  text: skill.forkMode === 'override' ? 'Revert' : 'Remove',
                  onClick: () => {
                    confirmDeleteSlug = skill.id;
                    renderCards();
                  },
                })
              );
            }
          }

          const drawer =
            activeForkCardKey === cardKey
              ? buildForkDrawer(skill, cardKey)
              : activeSeedCardKey === cardKey
                ? buildSeedDrawer(skill)
                : null;

          return el(
            'article',
            {
              className:
                'agy-cat-card seed-skill-card' +
                (skill.enabled === false ? ' is-paused' : '') +
                (skill.isPersonalCopy ? ' is-personal-copy' : ''),
              'data-accent': accent,
            },
            [
              el('div', { className: 'agy-cat-card-main' }, [
                el('div', { className: 'agy-cat-card-copy' }, [
                  metaRow,
                  titleRow,
                  el('p', { className: 'seed-card-sub', text: skill.subtitle, title: skill.subtitle }),
                  statRow,
                ]),
                previewThumb,
              ]),
              promptBox,
              el('div', { className: 'seed-card-actions agy-cat-card-foot' }, [
                el('div', { className: 'topbar-actions' }, leftBtns),
                el('div', { className: 'topbar-actions' }, rightBtns),
              ]),
              drawer,
            ]
          );
        });

        const rangeText =
          startNum === runningIdx
            ? SUI ? SUI.formatCardIndex(startNum) : String(startNum).padStart(2, '0')
            : (SUI ? SUI.formatCardIndex(startNum) : String(startNum).padStart(2, '0')) +
              '-' +
              (SUI ? SUI.formatCardIndex(runningIdx) : String(runningIdx).padStart(2, '0'));

        const catToggle =
          cat.scope === 'suite'
            ? makeToggleSwitch(cat.pluginEnabled !== false, 'Toggle entire category on/off', async (nextVal) => {
                try {
                  await apiPost('/api/toggle-category', {
                    plugin: cat.plugin,
                    categoryId: key,
                    enabled: nextVal,
                  });
                  await loadState();
                  showToast((nextVal ? 'Enabled ' : 'Paused ') + (cat.chipLabel || cat.categoryLabel));
                } catch (err) {
                  showToast('Category toggle failed: ' + err.message);
                }
              })
            : null;

        resultsContainer.appendChild(
          el('section', { className: 'agy-skill-group' }, [
            el('div', { className: 'agy-section-bar', 'data-accent': accent }, [
              el('div', { className: 'agy-section-left' }, [
                el('span', { className: 'agy-num-badge', text: rangeText }),
                el('h3', { className: 'card-title', text: cat.categoryLabel }),
              ]),
              el('div', { className: 'agy-section-right' }, [
                el('span', { className: 'agy-cat-pill', text: matching.length + ' skill' + (matching.length === 1 ? '' : 's') }),
                catToggle,
              ]),
            ]),
            el('div', { className: containerClass }, cards),
          ])
        );
      });

      countBadge.textContent = totalInFilter + ' / ' + totalVisibleCount;
      if (shownCount === 0) {
        resultsContainer.appendChild(
          el('div', { className: 'card muted', text: 'No skills match "' + skillsSearch + '".' })
        );
      }
    }

    searchInput.addEventListener('input', () => {
      skillsSearch = searchInput.value;
      renderCards();
    });

    const activeCatMeta = visibleCategories.find((c) => (c.categoryId || c.plugin) === skillsCategory);
    const activeCatTitle = activeCatMeta ? activeCatMeta.chipLabel || activeCatMeta.categoryLabel : 'All Skills';
    const layoutBtn = el('button', {
      type: 'button',
      className: 'agy-layout-btn' + (skillsLayout === 'list' ? ' active' : ''),
      'aria-pressed': skillsLayout === 'list' ? 'true' : 'false',
      'data-cta': 'toggle-layout',
      text: skillsLayout === 'grid' ? 'Detailed List' : '2-Col Grid',
      onClick: () => {
        skillsLayout = skillsLayout === 'grid' ? 'list' : 'grid';
        try {
          window.localStorage.setItem(LAYOUT_KEY, skillsLayout);
        } catch {}
        showToast(skillsLayout === 'list' ? 'Switched to Detailed List view' : 'Switched to 2-Col Grid view');
        render();
      },
    });

    const heroHead = el('div', { className: 'agy-hero-bar' }, [
      el('div', {}, [
        el('div', {
          className: 'agy-hero-eyebrow',
          text: activeCatTitle + ' \u00B7 ' + enabledSuiteCount + ' of ' + suiteSkillsCount + ' enabled \u00B7 ' + mySkillsCount + ' personal',
        }),
        el('h2', { className: 'agy-hero-title' }, [
          'Explore ' + suiteSkillsCount + ' skills. ',
          el('span', { className: 'agy-hero-accent', text: 'Ready to run.' }),
        ]),
      ]),
      el('div', { className: 'topbar-actions' }, [
        layoutBtn,
        el('span', { className: 'agy-count-pill agy-hero-count', text: 'v' + (appState.suiteVersion || '2.2.1') }),
      ]),
    ]);

    renderCards();

    const toggleClawyFromPill = () => {
      showClawyDrawer = !showClawyDrawer;
      if (!showClawyDrawer) {
        stopClawyVoiceSession(true);
        stopClawyLive(true);
        render();
        return;
      }
      showCreateSkillDrawer = false;
      if (skillsSearch.trim()) {
        runClawySkillAssistant(skillsSearch);
      } else {
        render();
      }
      setTimeout(() => {
        const ci = document.getElementById('clawy-ask-input');
        if (ci) ci.focus();
      }, 30);
    };

    const leadingClawyBtn = el(
      'button',
      {
        type: 'button',
        id: 'btn-clawy-mascot-pill',
        className: 'ask-clawy-btn',
        title: 'Ask Clawy to match a skill or launch a chat',
        onClick: toggleClawyFromPill,
      },
      [makeClawyBearImg('Clawy', 'ask-clawy-avatar')]
    );

    const clawyToggleBtn = el('button', {
      type: 'button',
      id: 'btn-clawy-inline',
      className: 'btn btn-secondary btn-sm btn-clawy' + (showClawyDrawer ? ' active' : ''),
      'data-cta': 'skills-ask-clawy',
      title: 'Ask Clawy to match a skill or launch a chat',
      text: 'Clawy',
      onClick: toggleClawyFromPill,
    });

    const searchPillNode = el('div', { className: 'agy-search-pill hub-ask-pill' }, [
      leadingClawyBtn,
      searchInput,
      el('div', { className: 'hub-ask-actions' }, [
        clawyToggleBtn,
        buildLivePillButton(false),
        countBadge,
      ]),
    ]);

    viewRoot.replaceChildren(
      el('div', { className: 'ai-inbox-wrap' }, [
        buildFileInspectorModal(),
        buildNewSkillDrawer(),
        el('div', { style: { marginBottom: '12px' } }, [
          searchPillNode,
          buildClawyAssistantDrawer(),
        ]),
        heroHead,
        el('div', { className: 'skills-toolbar' }, [
          el('div', { className: 'skills-chip-row' }, chipButtons),
        ]),
        el('div', { className: 'ai-topics-section' }, [resultsContainer]),
      ])
    );

    if (focusId) {
      const nextFocus = document.getElementById(focusId);
      if (nextFocus && typeof nextFocus.focus === 'function') {
        nextFocus.focus();
        if (selStart !== null && typeof nextFocus.setSelectionRange === 'function') {
          try {
            nextFocus.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart);
          } catch {}
        }
      }
    }
  }

  async function loadState() {
    appState = await apiGet('/api/state');
    render();
  }

  let tokenMeter = null;
  if (window.AGYTokenPill) {
    tokenMeter = window.AGYTokenPill.mount(document.getElementById('topbar-actions'));
  }

  document.getElementById('btn-new-skill').addEventListener('click', () => {
    showCreateSkillDrawer = !showCreateSkillDrawer;
    showClawyDrawer = false;
    render();
  });

  document.getElementById('btn-sync-updates').addEventListener('click', async () => {
    const btn = document.getElementById('btn-sync-updates');
    btn.textContent = 'Syncing...';
    try {
      const res = await apiPost('/api/incremental-sync', {});
      await loadState();
      showToast(
        res.updatedSkillsCount > 0
          ? 'Updated ' + res.updatedSkillsCount + ' skills (' + res.updatedFilesCount + ' files)'
          : 'All ' + (res.checkedSkillsCount || 43) + ' skills are up to date (v' + (res.suiteVersion || '2.2.1') + ')'
      );
    } catch (err) {
      showToast('Sync check offline or unreachable — local skills remain ready');
    } finally {
      btn.textContent = 'Sync Updates';
    }
  });

  document.getElementById('btn-refresh').addEventListener('click', () => {
    if (tokenMeter) tokenMeter.refresh();
    loadState().then(() => showToast('Refreshed suite & personal skills'));
  });

  loadState().catch((err) => {
    viewRoot.replaceChildren(
      el('div', { className: 'card' }, [el('strong', { text: 'Unable to load Skills Hub: ' }), err.message])
    );
  });
})();
